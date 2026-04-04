import { GoogleAuth } from 'google-auth-library';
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
const DEFAULT_REGION = 'us-central1';
const DEFAULT_MODEL = 'gemini-2.0-flash-001';

interface VertexResponseCandidate {
  readonly content?: {
    readonly parts?: ReadonlyArray<{
      readonly text?: string;
    }>;
  };
}

interface VertexResponse {
  readonly candidates?: ReadonlyArray<VertexResponseCandidate>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly totalTokenCount?: number;
  };
}

export interface VertexProviderOptions {
  readonly env: {
    readonly VERTEX_PROJECT: string | undefined;
    readonly VERTEX_REGION: string;
    readonly VERTEX_MODEL: string | undefined;
    readonly VERTEX_SERVICE_ACCOUNT_JSON: string | undefined;
  };
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

export function createVertexProvider(options: VertexProviderOptions): ReviewProvider {
  return new VertexReviewProvider(options);
}

class VertexReviewProvider implements ReviewProvider {
  readonly name = 'vertex';
  readonly model: string;

  private readonly project: string | undefined;
  private readonly region: string;
  private readonly serviceAccountJson: string | undefined;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: VertexProviderOptions) {
    this.project = options.env.VERTEX_PROJECT?.trim();
    this.region = options.env.VERTEX_REGION?.trim() || DEFAULT_REGION;
    this.model = options.env.VERTEX_MODEL?.trim() || DEFAULT_MODEL;
    this.serviceAccountJson = options.env.VERTEX_SERVICE_ACCOUNT_JSON?.trim();
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async review({ prompt }: ReviewProviderInput): Promise<ReviewResult> {
    const configIssue = this.getConfigIssue();

    if (configIssue) {
      return this.createFailureResult({
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'Vertex AI configuration is invalid',
        warnings: [configIssue],
      });
    }

    let token: string | null | undefined;

    try {
      const auth = new GoogleAuth({
        credentials: this.serviceAccountJson
          ? (JSON.parse(this.serviceAccountJson) as object)
          : undefined,
        scopes: ['https://www.googleapis.com/auth/cloud-platform'],
      });
      token = await auth.getAccessToken();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.createFailureResult({
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'Provider request failed',
        warnings: [`Vertex AI authentication failed: ${message}`],
      });
    }

    const apiUrl =
      `https://${this.region}-aiplatform.googleapis.com/v1/projects/${this.project}/locations/${this.region}/publishers/google/models/${this.model}:generateContent`;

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
            authorization: `Bearer ${token}`,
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
            warnings: [`Vertex AI request failed (HTTP ${response.status}): ${response.statusText}`],
          });
        }

        const payload = (await response.json()) as VertexResponse;
        const usage = this.toVertexUsage(payload.usageMetadata);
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
      warnings: ['Vertex AI request did not complete successfully'],
    });
  }

  private getConfigIssue(): string | null {
    if (!this.project) {
      return 'Missing VERTEX_PROJECT';
    }

    if (!this.model) {
      return 'Missing VERTEX_MODEL';
    }

    return null;
  }

  private toVertexUsage(
    usageMetadata: VertexResponse['usageMetadata'],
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
          warnings: ['Vertex AI response was not valid ReviewResult JSON'],
        },
        this.name,
        this.model,
      ),
    };
  }
}
