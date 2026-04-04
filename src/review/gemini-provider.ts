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
import {
  extractTextContent,
  stripMarkdownFence,
  withDiagnostics,
  withProviderDefaults,
} from './provider-helpers.js';
import { parseReviewResult } from './schema.js';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 1;

interface GeminiResponseCandidate {
  readonly content?: {
    readonly parts?: ReadonlyArray<{
      readonly text?: string;
    }>;
  };
}

interface GeminiResponse {
  readonly candidates?: ReadonlyArray<GeminiResponseCandidate>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly totalTokenCount?: number;
  };
}

export interface GeminiProviderOptions {
  readonly env: Pick<Env, 'GEMINI_API_KEY' | 'GEMINI_MODEL'> | {
    readonly GEMINI_API_KEY?: string;
    readonly GEMINI_MODEL?: string;
  };
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

export function createGeminiProvider(options: GeminiProviderOptions): ReviewProvider {
  return new GeminiReviewProvider(options);
}

class GeminiReviewProvider implements ReviewProvider {
  readonly name = 'gemini';
  readonly model: string;

  private readonly apiKey: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = options.env.GEMINI_API_KEY?.trim();
    this.model = options.env.GEMINI_MODEL?.trim() || 'gemini/unspecified';
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async review({ prompt }: ReviewProviderInput): Promise<ReviewResult> {
    const configIssue = this.getConfigIssue();

    if (configIssue) {
      return this.createFailureResult({
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'Gemini configuration is invalid',
        warnings: [configIssue],
      });
    }

    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`;
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await this.fetchImpl(apiUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: prompt.system }],
            },
            contents: [
              {
                parts: [{ text: prompt.user }],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
            },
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
            warnings: [`Gemini returned HTTP ${response.status}`],
          });
        }

        const payload = (await response.json()) as GeminiResponse;
        const usage = this.toGeminiUsage(payload.usageMetadata);
        const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
        const content = extractTextContent(rawText ?? null);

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
      warnings: ['Gemini request did not complete successfully'],
    });
  }

  private getConfigIssue(): string | null {
    if (!this.apiKey) {
      return 'Missing GEMINI_API_KEY';
    }

    return null;
  }

  private toGeminiUsage(
    usageMetadata: GeminiResponse['usageMetadata'],
  ): ReviewUsage | undefined {
    if (!usageMetadata) {
      return undefined;
    }

    const mapped: ReviewUsage = {
      ...(typeof usageMetadata.promptTokenCount === 'number'
        ? { promptTokens: usageMetadata.promptTokenCount }
        : {}),
      ...(typeof usageMetadata.candidatesTokenCount === 'number'
        ? { completionTokens: usageMetadata.candidatesTokenCount }
        : {}),
      ...(typeof usageMetadata.totalTokenCount === 'number'
        ? { totalTokens: usageMetadata.totalTokenCount }
        : {}),
    };

    return Object.keys(mapped).length === 0 ? undefined : mapped;
  }

  private createFailureResult(diagnostics: ReviewDiagnostics): ReviewResult {
    return {
      outcome: 'failure',
      summary: REVIEW_FAILURE_SUMMARY,
      findings: [],
      diagnostics: withProviderDefaults(diagnostics, this.name, this.model),
    };
  }

  private createMalformedOutputResult({
    latencyMs,
    usage,
  }: {
    latencyMs: number;
    usage: ReviewUsage | undefined;
  }): ReviewResult {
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
          warnings: ['Gemini response was not valid ReviewResult JSON'],
        },
        this.name,
        this.model,
      ),
    };
  }
}
