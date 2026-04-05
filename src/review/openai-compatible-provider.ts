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
  toOpenAICompatibleUsage,
  withDiagnostics,
  withProviderDefaults,
} from './provider-helpers.js';
import { parseReviewResult } from './schema.js';
import { withRetry, HttpStatusError } from '../shared/retry.js';

const DEFAULT_TIMEOUT_MS = 360_000;
const DEFAULT_MAX_RETRIES = 2;

interface OpenAICompatibleResponse {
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

export interface OpenAICompatibleProviderOptions {
  readonly env: Pick<
    Env,
    'OPENAI_COMPAT_API_KEY' | 'OPENAI_COMPAT_MODEL' | 'OPENAI_COMPAT_BASE_URL' | 'OPENAI_COMPAT_PROVIDER_NAME'
  > | {
    readonly OPENAI_COMPAT_API_KEY?: string;
    readonly OPENAI_COMPAT_MODEL?: string;
    readonly OPENAI_COMPAT_BASE_URL?: string;
    readonly OPENAI_COMPAT_PROVIDER_NAME?: string;
  };
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

export function createOpenAICompatibleProvider(options: OpenAICompatibleProviderOptions): ReviewProvider {
  return new OpenAICompatibleReviewProvider(options);
}

class OpenAICompatibleReviewProvider implements ReviewProvider {
  readonly name: string;
  readonly model: string;

  private readonly apiKey: string | undefined;
  private readonly apiUrl: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: OpenAICompatibleProviderOptions) {
    this.name = options.env.OPENAI_COMPAT_PROVIDER_NAME?.trim() || 'openai-compatible';
    this.model = options.env.OPENAI_COMPAT_MODEL?.trim() || 'openai-compatible/unspecified';
    this.apiKey = options.env.OPENAI_COMPAT_API_KEY?.trim();
    this.apiUrl = options.env.OPENAI_COMPAT_BASE_URL?.trim()
      ? `${options.env.OPENAI_COMPAT_BASE_URL.trim().replace(/\/$/, '')}/chat/completions`
      : undefined;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async review({ prompt }: ReviewProviderInput): Promise<ReviewResult> {
    const configIssue = this.getConfigIssue();

    if (configIssue) {
      return this.createFailureResult({
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: `${this.name} configuration is invalid`,
        warnings: [configIssue],
      });
    }

    const startedAt = Date.now();

    try {
      const result = await withRetry(
        async () => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

          try {
            const response = await this.fetchImpl(this.apiUrl!, {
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

            if (!response.ok) {
              const headers: Record<string, string> = {};
              response.headers.forEach((value, key) => { headers[key] = value; });
              throw new HttpStatusError(response.status, `${this.name} returned HTTP ${response.status}`, headers);
            }

            return response;
          } catch (error) {
            clearTimeout(timeoutId);
            throw error;
          }
        },
        { maxRetries: this.maxRetries },
      );

      const latencyMs = Date.now() - startedAt;
      const payload = (await result.json()) as OpenAICompatibleResponse;
      const usage = toOpenAICompatibleUsage(payload.usage);
      const content = extractTextContent(payload.choices?.[0]?.message?.content);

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
      const latencyMs = Date.now() - startedAt;
      const errorMessage = error instanceof Error ? error.message : String(error);

      if (error instanceof HttpStatusError) {
        return this.createFailureResult({
          latencyMs,
          errorCode: 'PROVIDER_REQUEST_FAILED',
          message: 'Provider request failed',
          warnings: [`${this.name} returned HTTP ${error.status}`],
        });
      }

      return this.createFailureResult({
        latencyMs,
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'Provider request failed',
        warnings: [`${this.name} request failed: ${errorMessage}`],
      });
    }
  }

  private getConfigIssue(): string | null {
    if (!this.apiKey) {
      return 'Missing OPENAI_COMPAT_API_KEY';
    }

    if (!this.apiUrl) {
      return 'Missing OPENAI_COMPAT_BASE_URL';
    }

    return null;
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
          warnings: [`${this.name} response was not valid ReviewResult JSON`],
        },
        this.name,
        this.model,
      ),
    };
  }
}

