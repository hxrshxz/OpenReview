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
import { toAnthropicUsage, withDiagnostics, withProviderDefaults } from './provider-helpers.js';
import { parseModelReviewResult } from './schema.js';
import { withRetry, HttpStatusError } from '../shared/retry.js';

const DEFAULT_TIMEOUT_MS = 360_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_MAX_TOKENS = 8192;
const REVIEW_RESULT_TOOL_NAME = 'emit_review_result';
const REVIEW_RESULT_TOOL_DESCRIPTION =
  'Return the final review result as structured JSON that matches the ReviewResult contract exactly. Use this tool once after completing the review. Do not emit prose or markdown outside the tool input.';

interface AnthropicResponse {
  readonly content?: ReadonlyArray<{
    readonly type?: string;
    readonly text?: string;
    readonly name?: string;
    readonly input?: unknown;
  }>;
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
  };
}

export interface AnthropicProviderOptions {
  readonly env:
    | Pick<
        Env,
        'ANTHROPIC_API_KEY' | 'ANTHROPIC_MODEL' | 'ANTHROPIC_BASE_URL' | 'ANTHROPIC_VERSION'
      >
    | {
        readonly ANTHROPIC_API_KEY?: string;
        readonly ANTHROPIC_MODEL?: string;
        readonly ANTHROPIC_BASE_URL?: string;
        readonly ANTHROPIC_VERSION?: string;
      };
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly maxTokens?: number;
}

export function createAnthropicProvider(options: AnthropicProviderOptions): ReviewProvider {
  return new AnthropicReviewProvider(options);
}

class AnthropicReviewProvider implements ReviewProvider {
  readonly name = 'anthropic';
  readonly model: string;

  private readonly apiKey: string | undefined;
  private readonly apiUrl: string | undefined;
  private readonly anthropicVersion: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxTokens: number;

  constructor(options: AnthropicProviderOptions) {
    this.apiKey = options.env.ANTHROPIC_API_KEY?.trim();
    this.model = options.env.ANTHROPIC_MODEL?.trim() || 'anthropic/unspecified';
    this.apiUrl = options.env.ANTHROPIC_BASE_URL?.trim()
      ? `${options.env.ANTHROPIC_BASE_URL.trim().replace(/\/$/, '')}/v1/messages`
      : undefined;
    this.anthropicVersion = options.env.ANTHROPIC_VERSION?.trim() || '2023-06-01';
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  }

  async review({ prompt }: ReviewProviderInput): Promise<ReviewResult> {
    const configIssue = this.getConfigIssue();

    if (configIssue) {
      return this.createFailureResult({
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'Anthropic configuration is invalid',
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
                'x-api-key': this.apiKey!,
                'anthropic-version': this.anthropicVersion,
                'content-type': 'application/json',
              },
              body: JSON.stringify({
                model: this.model,
                max_tokens: this.maxTokens,
                temperature: 0,
                system: prompt.system,
                tools: [
                  {
                    name: REVIEW_RESULT_TOOL_NAME,
                    description: REVIEW_RESULT_TOOL_DESCRIPTION,
                    input_schema: prompt.structuredOutput.anthropic,
                  },
                ],
                tool_choice: {
                  type: 'tool',
                  name: REVIEW_RESULT_TOOL_NAME,
                },
                messages: [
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
              response.headers.forEach((value, key) => {
                headers[key] = value;
              });
              throw new HttpStatusError(
                response.status,
                `Anthropic returned HTTP ${response.status}`,
                headers,
              );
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
      const payload = (await result.json()) as AnthropicResponse;
      const usage = toAnthropicUsage(payload.usage);
      const toolUseBlock = (payload.content ?? []).find(
        (block) => block.type === 'tool_use' && block.name === REVIEW_RESULT_TOOL_NAME,
      );

      if (!toolUseBlock) {
        return this.createMalformedOutputResult({ latencyMs, usage });
      }

      try {
        const parsed = parseModelReviewResult(toolUseBlock.input);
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
          warnings: [`Anthropic returned HTTP ${error.status}`],
        });
      }

      return this.createFailureResult({
        latencyMs,
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'Provider request failed',
        warnings: [`Anthropic request failed: ${errorMessage}`],
      });
    }
  }

  private getConfigIssue(): string | null {
    if (!this.apiKey) {
      return 'Missing ANTHROPIC_API_KEY';
    }

    if (!this.apiUrl) {
      return 'Missing ANTHROPIC_BASE_URL';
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
          warnings: ['Anthropic response was not valid ReviewResult JSON'],
        },
        this.name,
        this.model,
      ),
    };
  }
}
