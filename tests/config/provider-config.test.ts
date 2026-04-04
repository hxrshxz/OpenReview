import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../../src/config/env.js';

const baseEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3000',
  DATABASE_PATH: ':memory:',
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
};

describe('provider config environment contracts', () => {
  it('defaults to openrouter without requiring OpenAI-compatible or Anthropic fields', () => {
    const env = loadEnv({
      ...baseEnv,
      OPENROUTER_API_KEY: 'or-test-secret',
      OPENROUTER_MODEL: 'openrouter/test-model',
    });

    expect(env.GITHUB_API_BASE_URL).toBe('https://api.github.com');
    expect(env.OPENREVIEW_PROVIDER).toBe('openrouter');
    expect(env.OPENROUTER_BASE_URL).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(env.OPENROUTER_MODEL).toBe('openrouter/test-model');
    expect(env.OPENAI_COMPAT_PROVIDER_NAME).toBe('openai-compatible');
    expect(env.ANTHROPIC_VERSION).toBe('2023-06-01');
  });

  it('loads the OpenAI-compatible provider path without requiring OpenRouter or Anthropic credentials', () => {
    const env = loadEnv({
      ...baseEnv,
      OPENREVIEW_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_COMPAT_API_KEY: 'sk-test-secret',
      OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
      OPENAI_COMPAT_PROVIDER_NAME: 'openai',
    });

    expect(env.OPENREVIEW_PROVIDER).toBe('openai-compatible');
    expect(env.OPENAI_COMPAT_BASE_URL).toBe('https://api.openai.com/v1');
    expect(env.OPENAI_COMPAT_PROVIDER_NAME).toBe('openai');
  });

  it('loads the Anthropic provider path without requiring OpenRouter or OpenAI-compatible credentials', () => {
    const env = loadEnv({
      ...baseEnv,
      OPENREVIEW_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: 'anthropic-test-secret',
      ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
    });

    expect(env.OPENREVIEW_PROVIDER).toBe('anthropic');
    expect(env.ANTHROPIC_BASE_URL).toBe('https://api.anthropic.com');
    expect(env.ANTHROPIC_VERSION).toBe('2023-06-01');
    expect(env.ANTHROPIC_MODEL).toBe('claude-3-5-sonnet-latest');
  });

  it('fails OpenAI-compatible selection with stable provider-specific validation issues', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        OPENREVIEW_PROVIDER: 'openai-compatible',
        OPENAI_COMPAT_API_KEY: '',
        OPENAI_COMPAT_MODEL: '',
        OPENAI_COMPAT_BASE_URL: 'not-a-url',
      }),
    ).toThrowError(
      expect.objectContaining<Partial<EnvValidationError>>({
        code: 'ENV_VALIDATION_FAILED',
        issues: expect.arrayContaining([
          expect.objectContaining({ path: 'OPENAI_COMPAT_API_KEY' }),
          expect.objectContaining({ path: 'OPENAI_COMPAT_MODEL' }),
          expect.objectContaining({ path: 'OPENAI_COMPAT_BASE_URL' }),
        ]),
      }),
    );
  });

  it('fails Anthropic selection with stable provider-specific validation issues', () => {
    expect(() =>
      loadEnv({
        ...baseEnv,
        OPENREVIEW_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: '',
        ANTHROPIC_MODEL: '',
        ANTHROPIC_BASE_URL: 'not-a-url',
      }),
    ).toThrowError(
      expect.objectContaining<Partial<EnvValidationError>>({
        code: 'ENV_VALIDATION_FAILED',
        issues: expect.arrayContaining([
          expect.objectContaining({ path: 'ANTHROPIC_API_KEY' }),
          expect.objectContaining({ path: 'ANTHROPIC_MODEL' }),
          expect.objectContaining({ path: 'ANTHROPIC_BASE_URL' }),
        ]),
      }),
    );
  });
});
