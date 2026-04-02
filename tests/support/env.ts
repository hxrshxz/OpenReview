import { loadEnv, type Env } from '../../src/config/env.js';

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
    OPENROUTER_API_KEY: overrides.OPENROUTER_API_KEY ?? 'or-test-secret',
    OPENROUTER_MODEL: overrides.OPENROUTER_MODEL ?? 'openrouter/test-model',
  });
}
