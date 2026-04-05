import { loadEnv, type Env } from '../../src/config/env.js';

export const TEST_ADMIN_TOKEN = 'test-admin-token';

export function makeTestEnv(overrides: Partial<Env> = {}): Env {
  return loadEnv({
    NODE_ENV: overrides.NODE_ENV ?? 'test',
    LOG_LEVEL: overrides.LOG_LEVEL ?? 'silent',
    PORT: String(overrides.PORT ?? 3000),
    DATABASE_PATH: overrides.DATABASE_PATH ?? ':memory:',
    GITHUB_APP_ID: overrides.GITHUB_APP_ID ?? '12345',
    GITHUB_APP_PRIVATE_KEY:
      overrides.GITHUB_APP_PRIVATE_KEY ?? '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
    GITHUB_WEBHOOK_SECRET: overrides.GITHUB_WEBHOOK_SECRET ?? 'webhook-secret',
    GITHUB_API_BASE_URL: overrides.GITHUB_API_BASE_URL ?? 'https://api.github.com',
    OPENREVIEW_PROVIDER: overrides.OPENREVIEW_PROVIDER ?? 'openrouter',
    OPENROUTER_BASE_URL: overrides.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1/chat/completions',
    OPENROUTER_API_KEY: overrides.OPENROUTER_API_KEY ?? 'or-test-secret',
    OPENROUTER_MODEL: overrides.OPENROUTER_MODEL ?? 'openrouter/test-model',
    OPENAI_COMPAT_BASE_URL: overrides.OPENAI_COMPAT_BASE_URL ?? 'https://api.openai.com/v1',
    OPENAI_COMPAT_API_KEY: overrides.OPENAI_COMPAT_API_KEY ?? 'sk-test-secret',
    OPENAI_COMPAT_MODEL: overrides.OPENAI_COMPAT_MODEL ?? 'gpt-4.1-mini',
    OPENAI_COMPAT_PROVIDER_NAME: overrides.OPENAI_COMPAT_PROVIDER_NAME ?? 'openai-compatible',
    ANTHROPIC_BASE_URL: overrides.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com',
    ANTHROPIC_API_KEY: overrides.ANTHROPIC_API_KEY ?? 'anthropic-test-secret',
    ANTHROPIC_MODEL: overrides.ANTHROPIC_MODEL ?? 'claude-3-5-sonnet-latest',
    ANTHROPIC_VERSION: overrides.ANTHROPIC_VERSION ?? '2023-06-01',
    ADMIN_TOKEN: overrides.ADMIN_TOKEN ?? TEST_ADMIN_TOKEN,
  });
}
