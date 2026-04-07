import { z } from 'zod';
import { assertNever } from '../shared/type-utils.js';

export const reviewProviders = [
  'openrouter',
  'openai-compatible',
  'anthropic',
  'gemini',
  'openai',
  'ollama',
  'lm-studio',
  'llamacpp',
  'bedrock',
  'vertex',
  'copilot',
] as const;
export type ReviewProviderName = (typeof reviewProviders)[number];

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_PATH: z.string().min(1, 'DATABASE_PATH is required'),
    GITHUB_APP_ID: z.string().min(1, 'GITHUB_APP_ID is required'),
    GITHUB_APP_PRIVATE_KEY: z.string().min(1, 'GITHUB_APP_PRIVATE_KEY is required'),
    GITHUB_WEBHOOK_SECRET: z.string().min(1, 'GITHUB_WEBHOOK_SECRET is required'),
    GITHUB_API_BASE_URL: z.string().default('https://api.github.com'),
    OPENREVIEW_PROVIDER: z.enum(reviewProviders).default('openrouter'),
    OPENROUTER_BASE_URL: z.string().default('https://openrouter.ai/api/v1/chat/completions'),
    OPENROUTER_API_KEY: z.string().optional(),
    OPENROUTER_MODEL: z.string().optional(),
    OPENAI_COMPAT_BASE_URL: z.string().optional(),
    OPENAI_COMPAT_API_KEY: z.string().optional(),
    OPENAI_COMPAT_MODEL: z.string().optional(),
    OPENAI_COMPAT_PROVIDER_NAME: z.string().min(1).default('openai-compatible'),
    ANTHROPIC_BASE_URL: z.string().default('https://api.anthropic.com'),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().optional(),
    ANTHROPIC_VERSION: z.string().min(1).default('2023-06-01'),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().optional(),
    // OpenAI direct
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_MODEL: z.string().optional(),
    // Ollama
    OLLAMA_MODEL: z.string().optional(),
    OLLAMA_BASE_URL: z.string().default('http://localhost:11434/v1'),
    // LM Studio
    LM_STUDIO_MODEL: z.string().optional(),
    LM_STUDIO_BASE_URL: z.string().default('http://localhost:1234/v1'),
    // llama.cpp
    LLAMACPP_MODEL: z.string().optional(),
    LLAMACPP_BASE_URL: z.string().default('http://localhost:8080/v1'),
    // Amazon Bedrock
    AWS_ACCESS_KEY_ID: z.string().optional(),
    AWS_SECRET_ACCESS_KEY: z.string().optional(),
    AWS_REGION: z.string().default('us-east-1'),
    BEDROCK_MODEL: z.string().optional(),
    // Google Vertex AI
    VERTEX_PROJECT: z.string().optional(),
    VERTEX_REGION: z.string().default('us-central1'),
    VERTEX_MODEL: z.string().optional(),
    VERTEX_SERVICE_ACCOUNT_JSON: z.string().optional(),
    // GitHub Copilot
    GITHUB_TOKEN: z.string().optional(),
    COPILOT_MODEL: z.string().optional(),
    // Admin authentication
    ADMIN_TOKEN: z.string().optional(),
  })
  .superRefine((value, context) => {
    requireUrl(
      context,
      ['GITHUB_API_BASE_URL'],
      value.GITHUB_API_BASE_URL,
      'GITHUB_API_BASE_URL is required',
    );

    switch (value.OPENREVIEW_PROVIDER) {
      case 'openrouter':
        requireUrl(
          context,
          ['OPENROUTER_BASE_URL'],
          value.OPENROUTER_BASE_URL,
          'OPENROUTER_BASE_URL is required',
        );
        requireString(
          context,
          ['OPENROUTER_API_KEY'],
          value.OPENROUTER_API_KEY,
          'OPENROUTER_API_KEY is required',
        );
        requireString(
          context,
          ['OPENROUTER_MODEL'],
          value.OPENROUTER_MODEL,
          'OPENROUTER_MODEL is required',
        );
        return;
      case 'openai-compatible':
        requireString(
          context,
          ['OPENAI_COMPAT_API_KEY'],
          value.OPENAI_COMPAT_API_KEY,
          'OPENAI_COMPAT_API_KEY is required',
        );
        requireString(
          context,
          ['OPENAI_COMPAT_MODEL'],
          value.OPENAI_COMPAT_MODEL,
          'OPENAI_COMPAT_MODEL is required',
        );
        requireUrl(
          context,
          ['OPENAI_COMPAT_BASE_URL'],
          value.OPENAI_COMPAT_BASE_URL,
          'OPENAI_COMPAT_BASE_URL is required',
        );
        return;
      case 'anthropic':
        requireString(
          context,
          ['ANTHROPIC_API_KEY'],
          value.ANTHROPIC_API_KEY,
          'ANTHROPIC_API_KEY is required',
        );
        requireString(
          context,
          ['ANTHROPIC_MODEL'],
          value.ANTHROPIC_MODEL,
          'ANTHROPIC_MODEL is required',
        );
        requireUrl(
          context,
          ['ANTHROPIC_BASE_URL'],
          value.ANTHROPIC_BASE_URL,
          'ANTHROPIC_BASE_URL is required',
        );
        return;
      case 'gemini':
        requireString(
          context,
          ['GEMINI_API_KEY'],
          value.GEMINI_API_KEY,
          'GEMINI_API_KEY is required',
        );
        requireString(context, ['GEMINI_MODEL'], value.GEMINI_MODEL, 'GEMINI_MODEL is required');
        return;
      case 'openai':
        requireString(
          context,
          ['OPENAI_API_KEY'],
          value.OPENAI_API_KEY,
          'OPENAI_API_KEY is required',
        );
        requireString(context, ['OPENAI_MODEL'], value.OPENAI_MODEL, 'OPENAI_MODEL is required');
        return;
      case 'ollama':
        requireString(context, ['OLLAMA_MODEL'], value.OLLAMA_MODEL, 'OLLAMA_MODEL is required');
        return;
      case 'lm-studio':
        requireString(
          context,
          ['LM_STUDIO_MODEL'],
          value.LM_STUDIO_MODEL,
          'LM_STUDIO_MODEL is required',
        );
        return;
      case 'llamacpp':
        requireString(
          context,
          ['LLAMACPP_MODEL'],
          value.LLAMACPP_MODEL,
          'LLAMACPP_MODEL is required',
        );
        return;
      case 'bedrock':
        requireString(
          context,
          ['AWS_ACCESS_KEY_ID'],
          value.AWS_ACCESS_KEY_ID,
          'AWS_ACCESS_KEY_ID is required',
        );
        requireString(
          context,
          ['AWS_SECRET_ACCESS_KEY'],
          value.AWS_SECRET_ACCESS_KEY,
          'AWS_SECRET_ACCESS_KEY is required',
        );
        requireString(context, ['BEDROCK_MODEL'], value.BEDROCK_MODEL, 'BEDROCK_MODEL is required');
        return;
      case 'vertex':
        requireString(
          context,
          ['VERTEX_PROJECT'],
          value.VERTEX_PROJECT,
          'VERTEX_PROJECT is required',
        );
        requireString(context, ['VERTEX_MODEL'], value.VERTEX_MODEL, 'VERTEX_MODEL is required');
        return;
      case 'copilot':
        requireString(context, ['GITHUB_TOKEN'], value.GITHUB_TOKEN, 'GITHUB_TOKEN is required');
        return;
      default:
        return assertNever(value.OPENREVIEW_PROVIDER);
    }
  });

export type Env = z.output<typeof envSchema>;

export interface EnvIssue {
  path: string;
  message: string;
}

export class EnvValidationError extends Error {
  readonly code = 'ENV_VALIDATION_FAILED';
  readonly issues: EnvIssue[];

  constructor(issues: EnvIssue[]) {
    super(`Environment validation failed for ${issues.map((issue) => issue.path).join(', ')}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.') || 'env',
      message: issue.message,
    }));

    throw new EnvValidationError(issues);
  }

  return parsed.data;
}

function requireString(
  context: z.RefinementCtx,
  path: [string],
  value: string | undefined,
  message: string,
): void {
  if (typeof value !== 'string' || value.trim() === '') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message,
    });
  }
}

// ── CLI-only env schema (no server fields like DATABASE_PATH, GITHUB_APP_*) ──

const cliEnvSchema = z
  .object({
    OPENREVIEW_PROVIDER: z.enum(reviewProviders).default('openrouter'),
    // OpenRouter
    OPENROUTER_BASE_URL: z.string().default('https://openrouter.ai/api/v1/chat/completions'),
    OPENROUTER_API_KEY: z.string().optional(),
    OPENROUTER_MODEL: z.string().optional(),
    // OpenAI-compatible
    OPENAI_COMPAT_BASE_URL: z.string().optional(),
    OPENAI_COMPAT_API_KEY: z.string().optional(),
    OPENAI_COMPAT_MODEL: z.string().optional(),
    OPENAI_COMPAT_PROVIDER_NAME: z.string().min(1).default('openai-compatible'),
    // Anthropic
    ANTHROPIC_BASE_URL: z.string().default('https://api.anthropic.com'),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().optional(),
    ANTHROPIC_VERSION: z.string().min(1).default('2023-06-01'),
    // Gemini
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().optional(),
    // OpenAI direct
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_MODEL: z.string().optional(),
    // Ollama
    OLLAMA_MODEL: z.string().optional(),
    OLLAMA_BASE_URL: z.string().default('http://localhost:11434/v1'),
    // LM Studio
    LM_STUDIO_MODEL: z.string().optional(),
    LM_STUDIO_BASE_URL: z.string().default('http://localhost:1234/v1'),
    // llama.cpp
    LLAMACPP_MODEL: z.string().optional(),
    LLAMACPP_BASE_URL: z.string().default('http://localhost:8080/v1'),
    // Amazon Bedrock
    AWS_ACCESS_KEY_ID: z.string().optional(),
    AWS_SECRET_ACCESS_KEY: z.string().optional(),
    AWS_REGION: z.string().default('us-east-1'),
    BEDROCK_MODEL: z.string().optional(),
    // Google Vertex AI
    VERTEX_PROJECT: z.string().optional(),
    VERTEX_REGION: z.string().default('us-central1'),
    VERTEX_MODEL: z.string().optional(),
    VERTEX_SERVICE_ACCOUNT_JSON: z.string().optional(),
    // GitHub Copilot
    GITHUB_TOKEN: z.string().optional(),
    COPILOT_MODEL: z.string().optional(),
  })
  .superRefine((value, context) => {
    switch (value.OPENREVIEW_PROVIDER) {
      case 'openrouter':
        requireUrl(
          context,
          ['OPENROUTER_BASE_URL'],
          value.OPENROUTER_BASE_URL,
          'OPENROUTER_BASE_URL is required',
        );
        requireString(
          context,
          ['OPENROUTER_API_KEY'],
          value.OPENROUTER_API_KEY,
          'OPENROUTER_API_KEY is required',
        );
        requireString(
          context,
          ['OPENROUTER_MODEL'],
          value.OPENROUTER_MODEL,
          'OPENROUTER_MODEL is required',
        );
        return;
      case 'openai-compatible':
        requireString(
          context,
          ['OPENAI_COMPAT_API_KEY'],
          value.OPENAI_COMPAT_API_KEY,
          'OPENAI_COMPAT_API_KEY is required',
        );
        requireString(
          context,
          ['OPENAI_COMPAT_MODEL'],
          value.OPENAI_COMPAT_MODEL,
          'OPENAI_COMPAT_MODEL is required',
        );
        requireUrl(
          context,
          ['OPENAI_COMPAT_BASE_URL'],
          value.OPENAI_COMPAT_BASE_URL,
          'OPENAI_COMPAT_BASE_URL is required',
        );
        return;
      case 'anthropic':
        requireString(
          context,
          ['ANTHROPIC_API_KEY'],
          value.ANTHROPIC_API_KEY,
          'ANTHROPIC_API_KEY is required',
        );
        requireString(
          context,
          ['ANTHROPIC_MODEL'],
          value.ANTHROPIC_MODEL,
          'ANTHROPIC_MODEL is required',
        );
        requireUrl(
          context,
          ['ANTHROPIC_BASE_URL'],
          value.ANTHROPIC_BASE_URL,
          'ANTHROPIC_BASE_URL is required',
        );
        return;
      case 'gemini':
        requireString(
          context,
          ['GEMINI_API_KEY'],
          value.GEMINI_API_KEY,
          'GEMINI_API_KEY is required',
        );
        requireString(context, ['GEMINI_MODEL'], value.GEMINI_MODEL, 'GEMINI_MODEL is required');
        return;
      case 'openai':
        requireString(
          context,
          ['OPENAI_API_KEY'],
          value.OPENAI_API_KEY,
          'OPENAI_API_KEY is required',
        );
        requireString(context, ['OPENAI_MODEL'], value.OPENAI_MODEL, 'OPENAI_MODEL is required');
        return;
      case 'ollama':
        requireString(context, ['OLLAMA_MODEL'], value.OLLAMA_MODEL, 'OLLAMA_MODEL is required');
        return;
      case 'lm-studio':
        requireString(
          context,
          ['LM_STUDIO_MODEL'],
          value.LM_STUDIO_MODEL,
          'LM_STUDIO_MODEL is required',
        );
        return;
      case 'llamacpp':
        requireString(
          context,
          ['LLAMACPP_MODEL'],
          value.LLAMACPP_MODEL,
          'LLAMACPP_MODEL is required',
        );
        return;
      case 'bedrock':
        requireString(
          context,
          ['AWS_ACCESS_KEY_ID'],
          value.AWS_ACCESS_KEY_ID,
          'AWS_ACCESS_KEY_ID is required',
        );
        requireString(
          context,
          ['AWS_SECRET_ACCESS_KEY'],
          value.AWS_SECRET_ACCESS_KEY,
          'AWS_SECRET_ACCESS_KEY is required',
        );
        requireString(context, ['BEDROCK_MODEL'], value.BEDROCK_MODEL, 'BEDROCK_MODEL is required');
        return;
      case 'vertex':
        requireString(
          context,
          ['VERTEX_PROJECT'],
          value.VERTEX_PROJECT,
          'VERTEX_PROJECT is required',
        );
        requireString(context, ['VERTEX_MODEL'], value.VERTEX_MODEL, 'VERTEX_MODEL is required');
        return;
      case 'copilot':
        requireString(context, ['GITHUB_TOKEN'], value.GITHUB_TOKEN, 'GITHUB_TOKEN is required');
        return;
      default:
        return assertNever(value.OPENREVIEW_PROVIDER);
    }
  });

export type CliEnv = z.output<typeof cliEnvSchema>;

/**
 * Load and validate only the provider-related env vars needed for CLI review.
 * Does NOT require server fields (DATABASE_PATH, GITHUB_APP_*, etc.).
 */
export function loadCliEnv(source: NodeJS.ProcessEnv = process.env): CliEnv {
  const parsed = cliEnvSchema.safeParse(source);

  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.') || 'env',
      message: issue.message,
    }));

    throw new EnvValidationError(issues);
  }

  return parsed.data;
}

function requireUrl(
  context: z.RefinementCtx,
  path: [string],
  value: string | undefined,
  requiredMessage: string,
): void {
  if (typeof value !== 'string' || value.trim() === '') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: requiredMessage,
    });
    return;
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: `${path[0]} must use http:// or https:// protocol`,
      });
    }
  } catch {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: `${path[0]} must be a valid URL`,
    });
  }
}
