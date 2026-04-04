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

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 1;
const TOKEN_EXPIRY_BUFFER_S = 60;

const COPILOT_TOKEN_URL = 'https://api.github.com/copilot_internal/v2/token';
const COPILOT_COMPLETIONS_URL = 'https://api.githubcopilot.com/chat/completions';

interface CopilotTokenResponse {
  readonly token: string;
  readonly expires_at: number;
}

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

export interface CopilotProviderOptions {
  readonly env: Pick<Env, 'GITHUB_TOKEN' | 'COPILOT_MODEL'> | {
    readonly GITHUB_TOKEN?: string;
    readonly COPILOT_MODEL?: string;
  };
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

export function createCopilotProvider(options: CopilotProviderOptions): ReviewProvider {
  return new CopilotReviewProvider(options);
}

class CopilotReviewProvider implements ReviewProvider {
  readonly name = 'copilot';
  readonly model: string;

  private readonly githubToken: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  private cachedToken: { token: string; expiresAt: number } | undefined;

  constructor(options: CopilotProviderOptions) {
    this.githubToken = options.env.GITHUB_TOKEN?.trim();
    this.model = options.env.COPILOT_MODEL?.trim() || 'gpt-4o';
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async review({ prompt }: ReviewProviderInput): Promise<ReviewResult> {
    const configIssue = this.getConfigIssue();

    if (configIssue) {
      return this.createFailureResult({
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'Copilot configuration is invalid',
        warnings: [configIssue],
      });
    }

    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const copilotToken = await this.getCopilotToken();
        const response = await this.fetchImpl(COPILOT_COMPLETIONS_URL, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${copilotToken}`,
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
            warnings: [`Copilot returned HTTP ${response.status}`],
          });
        }

        const payload = (await response.json()) as OpenAICompatibleResponse;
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
      warnings: ['Copilot request did not complete successfully'],
    });
  }

  private async getCopilotToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);

    if (this.cachedToken && this.cachedToken.expiresAt - TOKEN_EXPIRY_BUFFER_S > now) {
      return this.cachedToken.token;
    }

    const response = await this.fetchImpl(COPILOT_TOKEN_URL, {
      method: 'GET',
      headers: {
        authorization: `token ${this.githubToken}`,
        accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to obtain Copilot token: HTTP ${response.status}`);
    }

    const payload = (await response.json()) as CopilotTokenResponse;

    this.cachedToken = {
      token: payload.token,
      expiresAt: payload.expires_at,
    };

    return this.cachedToken.token;
  }

  private getConfigIssue(): string | null {
    if (!this.githubToken) {
      return 'Missing GITHUB_TOKEN';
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
          warnings: ['Copilot response was not valid ReviewResult JSON'],
        },
        this.name,
        this.model,
      ),
    };
  }
}
