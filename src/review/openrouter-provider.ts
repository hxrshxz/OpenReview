import type { Env } from '../config/env.js';
import {
  REVIEW_DEGRADED_SUMMARY,
  REVIEW_FAILURE_SUMMARY,
  type ReviewDiagnostics,
  type ReviewProvider,
  type ReviewProviderInput,
  type ReviewResult,
  type ReviewUsage,
} from './contracts.js';
import { parseReviewResult } from './schema.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 1;

interface OpenRouterResponse {
  readonly choices?: ReadonlyArray<{
    readonly message?: {
      readonly content?: unknown;
    };
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
  };
}

export interface OpenRouterProviderOptions {
  readonly env: Pick<Env, 'OPENROUTER_API_KEY' | 'OPENROUTER_MODEL'> | {
    readonly OPENROUTER_API_KEY?: string;
    readonly OPENROUTER_MODEL?: string;
  };
  readonly fetch?: typeof fetch;
  readonly apiUrl?: string;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

export function createOpenRouterProvider(options: OpenRouterProviderOptions): ReviewProvider {
  return new OpenRouterReviewProvider(options);
}

class OpenRouterReviewProvider implements ReviewProvider {
  readonly name = 'openrouter';
  readonly model: string;

  private readonly apiKey: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly apiUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: OpenRouterProviderOptions) {
    this.apiKey = options.env.OPENROUTER_API_KEY?.trim();
    this.model = options.env.OPENROUTER_MODEL?.trim() || 'openrouter/unspecified';
    this.fetchImpl = options.fetch ?? fetch;
    this.apiUrl = options.apiUrl ?? OPENROUTER_API_URL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async review({ prompt }: ReviewProviderInput): Promise<ReviewResult> {
    if (!this.apiKey) {
      return this.createFailureResult({
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'OpenRouter configuration is invalid',
        warnings: ['Missing OPENROUTER_API_KEY'],
      });
    }

    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await this.fetchImpl(this.apiUrl, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: this.model,
            temperature: 0,
            messages: [
              {
                role: 'system',
                content: prompt.system,
              },
              {
                role: 'user',
                content: prompt.user,
              },
            ],
          }),
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        const latencyMs = Date.now() - startedAt;

        if (!response.ok) {
          if (attempt < this.maxRetries && response.status >= 500) {
            continue;
          }

          return this.createFailureResult({
            latencyMs,
            errorCode: 'PROVIDER_REQUEST_FAILED',
            message: 'Provider request failed',
            warnings: [`OpenRouter returned HTTP ${response.status}`],
          });
        }

        const payload = (await response.json()) as OpenRouterResponse;
        const usage = toUsage(payload.usage);
        const content = extractMessageContent(payload.choices?.[0]?.message?.content);

        if (!content) {
          return this.createMalformedOutputResult({ latencyMs, usage });
        }

        try {
          const parsed = parseReviewResult(JSON.parse(stripMarkdownFence(content)));
          const providerDiagnostics: ReviewDiagnostics = {
            provider: this.name,
            model: this.model,
            latencyMs,
            ...(usage ? { usage } : {}),
          };

          return withDiagnostics(parsed, providerDiagnostics);
        } catch {
          return this.createMalformedOutputResult({ latencyMs, usage });
        }
      } catch (error) {
        clearTimeout(timeoutId);
        lastError = error;

        if (attempt < this.maxRetries) {
          continue;
        }
      }
    }

    void lastError;

    return this.createFailureResult({
      errorCode: 'PROVIDER_REQUEST_FAILED',
      message: 'Provider request failed',
      warnings: ['OpenRouter request did not complete successfully'],
    });
  }

  private createFailureResult(diagnostics: ReviewDiagnostics): ReviewResult {
    return {
      outcome: 'failure',
      summary: REVIEW_FAILURE_SUMMARY,
      findings: [],
      diagnostics: withProviderDefaults(diagnostics, this.name, this.model),
    };
  }

  private createMalformedOutputResult({ latencyMs, usage }: { latencyMs: number; usage: ReviewUsage | undefined }): ReviewResult {
    return {
      outcome: 'neutral',
      summary: REVIEW_DEGRADED_SUMMARY,
      findings: [],
      diagnostics: withProviderDefaults(
        {
          latencyMs,
          ...(usage ? { usage } : {}),
          errorCode: 'PROVIDER_RESPONSE_INVALID',
          message: 'Provider returned malformed review output',
          warnings: ['OpenRouter response was not valid ReviewResult JSON'],
        },
        this.name,
        this.model,
      ),
    };
  }
}

function extractMessageContent(content: unknown): string | null {
  if (typeof content === 'string' && content.trim() !== '') {
    return content;
  }

  if (!Array.isArray(content)) {
    return null;
  }

  const text = content
    .map((part) => {
      if (typeof part === 'string') {
        return part;
      }

      if (isRecord(part) && typeof part.text === 'string') {
        return part.text;
      }

      return '';
    })
    .join('')
    .trim();

  return text === '' ? null : text;
}

function stripMarkdownFence(value: string): string {
  return value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
}

function toUsage(usage: OpenRouterResponse['usage']): ReviewUsage | undefined {
  if (!usage) {
    return undefined;
  }

  const mapped: ReviewUsage = {
    ...(typeof usage.prompt_tokens === 'number' ? { promptTokens: usage.prompt_tokens } : {}),
    ...(typeof usage.completion_tokens === 'number' ? { completionTokens: usage.completion_tokens } : {}),
    ...(typeof usage.total_tokens === 'number' ? { totalTokens: usage.total_tokens } : {}),
  };

  return Object.keys(mapped).length === 0 ? undefined : mapped;
}

function withDiagnostics(result: ReviewResult, diagnostics: ReviewDiagnostics): ReviewResult {
  const mergedDiagnostics = mergeDiagnostics(result.diagnostics, diagnostics);

  return mergedDiagnostics ? { ...result, diagnostics: mergedDiagnostics } : result;
}

function withProviderDefaults(diagnostics: ReviewDiagnostics, provider: string, model: string): ReviewDiagnostics {
  return mergeDiagnostics(diagnostics, { provider, model }) ?? { provider, model };
}

function mergeDiagnostics(base: ReviewDiagnostics | undefined, extra: ReviewDiagnostics | undefined): ReviewDiagnostics | undefined {
  if (!base && !extra) {
    return undefined;
  }

  const provider = extra?.provider ?? base?.provider;
  const model = extra?.model ?? base?.model;
  const latencyMs = extra?.latencyMs ?? base?.latencyMs;
  const usage = extra?.usage ?? base?.usage;
  const errorCode = extra?.errorCode ?? base?.errorCode;
  const message = extra?.message ?? base?.message;
  const warnings = [...new Set([...(base?.warnings ?? []), ...(extra?.warnings ?? [])])];

  const merged: ReviewDiagnostics = {
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(typeof latencyMs === 'number' ? { latencyMs } : {}),
    ...(usage ? { usage } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(message ? { message } : {}),
  };

  return Object.keys(merged).length === 0 ? undefined : merged;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
