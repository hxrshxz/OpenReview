import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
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
  toAnthropicUsage,
  withDiagnostics,
  withProviderDefaults,
} from './provider-helpers.js';
import { parseReviewResult } from './schema.js';

const DEFAULT_MODEL = 'anthropic.claude-3-5-sonnet-20241022-v2:0';
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_MAX_TOKENS = 4096;

interface BedrockAnthropicResponse {
  readonly content?: ReadonlyArray<{
    readonly type?: string;
    readonly text?: string;
  }>;
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
  };
}

export interface BedrockProviderOptions {
  readonly env: {
    readonly AWS_ACCESS_KEY_ID: string | undefined;
    readonly AWS_SECRET_ACCESS_KEY: string | undefined;
    readonly AWS_REGION: string;
    readonly BEDROCK_MODEL: string | undefined;
  };
}

export function createBedrockProvider(options: BedrockProviderOptions): ReviewProvider {
  return new BedrockReviewProvider(options);
}

class BedrockReviewProvider implements ReviewProvider {
  readonly name = 'bedrock';
  readonly model: string;

  private readonly accessKeyId: string | undefined;
  private readonly secretAccessKey: string | undefined;
  private readonly region: string;
  private readonly maxRetries: number;
  private readonly maxTokens: number;

  constructor(options: BedrockProviderOptions) {
    this.accessKeyId = options.env.AWS_ACCESS_KEY_ID?.trim();
    this.secretAccessKey = options.env.AWS_SECRET_ACCESS_KEY?.trim();
    this.region = options.env.AWS_REGION.trim();
    this.model = options.env.BEDROCK_MODEL?.trim() ?? DEFAULT_MODEL;
    this.maxRetries = DEFAULT_MAX_RETRIES;
    this.maxTokens = DEFAULT_MAX_TOKENS;
  }

  async review({ prompt }: ReviewProviderInput): Promise<ReviewResult> {
    const configIssue = this.getConfigIssue();

    if (configIssue) {
      return this.createFailureResult({
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'Bedrock configuration is invalid',
        warnings: [configIssue],
      });
    }

    const client = new BedrockRuntimeClient({
      region: this.region,
      credentials: {
        accessKeyId: this.accessKeyId!,
        secretAccessKey: this.secretAccessKey!,
      },
    });

    const requestBody = {
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: this.maxTokens,
      system: prompt.system,
      messages: [
        {
          role: 'user',
          content: prompt.user,
        },
      ],
    };

    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const startedAt = Date.now();

      try {
        const command = new InvokeModelCommand({
          modelId: this.model,
          contentType: 'application/json',
          accept: 'application/json',
          body: Buffer.from(JSON.stringify(requestBody)),
        });

        const response = await client.send(command);
        const latencyMs = Date.now() - startedAt;

        const rawBody = Buffer.from(response.body).toString('utf-8');
        const payload = JSON.parse(rawBody) as BedrockAnthropicResponse;

        const usage = toAnthropicUsage(payload.usage);
        const textBlocks = (payload.content ?? []).filter((block) => block.type === 'text');
        const content = extractTextContent(textBlocks.map((block) => block.text ?? ''));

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
        lastError = error;

        if (attempt < this.maxRetries) {
          continue;
        }
      }
    }

    void lastError;

    const errorMessage =
      lastError instanceof Error ? lastError.message : String(lastError);

    return this.createFailureResult({
      errorCode: 'PROVIDER_REQUEST_FAILED',
      message: 'Provider request failed',
      warnings: [`Bedrock invocation failed: ${errorMessage}`],
    });
  }

  private getConfigIssue(): string | null {
    if (!this.accessKeyId) {
      return 'Missing AWS_ACCESS_KEY_ID';
    }

    if (!this.secretAccessKey) {
      return 'Missing AWS_SECRET_ACCESS_KEY';
    }

    if (!this.region) {
      return 'Missing AWS_REGION';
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
          warnings: ['Bedrock response was not valid ReviewResult JSON'],
        },
        this.name,
        this.model,
      ),
    };
  }
}
