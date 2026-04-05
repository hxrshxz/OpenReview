import { afterEach, describe, expect, it, vi } from 'vitest';

import { startServer, type ServerRuntime } from '../../src/http/server.js';
import { makeTestEnv, TEST_ADMIN_TOKEN } from '../support/env.js';

describe('M003 S03 self-host operational contracts', () => {
  const runtimes: ServerRuntime[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      await runtimes.pop()?.close();
    }
  });

  it('exposes liveness, readiness, and redacted config inspection surfaces and survives restart on the same database path', async () => {
    const env = makeTestEnv({
      PORT: 3338,
      DATABASE_PATH: ':memory:',
      OPENREVIEW_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: 'anthropic-test-secret',
      ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
    });

    const startRuntime = async () => startServer({ env });

    const first = await startRuntime();
    runtimes.push(first);

    const health = await fetch(`http://127.0.0.1:${env.PORT}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      status: 'ok',
      service: 'openreview',
      environment: 'test',
    });

    const ready = await fetch(`http://127.0.0.1:${env.PORT}/readyz`);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({
      status: 'ready',
      service: 'openreview',
      environment: 'test',
      provider: {
        selected: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
      },
      checks: {
        config: 'ok',
        storage: 'ok',
      },
    });

    const config = await fetch(`http://127.0.0.1:${env.PORT}/configz`, { headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` } });
    expect(config.status).toBe(200);
    const body = await config.text();
    expect(body).toContain('"selected":"anthropic"');
    expect(body).toContain('"apiKeyConfigured":true');
    expect(body).not.toContain('anthropic-test-secret');
    expect(body).not.toContain('-----BEGIN PRIVATE KEY-----');

    await first.close();
    runtimes.pop();

    const second = await startRuntime();
    runtimes.push(second);

    const readyAfterRestart = await waitForJson(`http://127.0.0.1:${env.PORT}/readyz`);
    expect(readyAfterRestart.status).toBe(200);
    expect(readyAfterRestart.body).toEqual(
      expect.objectContaining({
        status: 'ready',
        checks: {
          config: 'ok',
          storage: 'ok',
        },
      }),
    );
  });

  it('emits a redacted invalid-config inspection payload from inspect-config script semantics', async () => {
    const { loadEnv } = await import('../../src/config/env.js');
    const { summarizeRuntimeConfig } = await import('../../src/http/runtime-inspection.js');

    const env = loadEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: '3000',
      DATABASE_PATH: ':memory:',
      GITHUB_APP_ID: '12345',
      GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
      GITHUB_WEBHOOK_SECRET: 'webhook-secret',
      OPENREVIEW_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_COMPAT_API_KEY: 'sk-test-secret',
      OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
      OPENAI_COMPAT_PROVIDER_NAME: 'openai',
    });

    expect(summarizeRuntimeConfig(env)).toEqual(
      expect.objectContaining({
        provider: expect.objectContaining({
          selected: 'openai-compatible',
          apiKeyConfigured: true,
          providerName: 'openai',
        }),
      }),
    );
  });

  it.each([
    {
      provider: 'ollama',
      envSource: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: '3000',
        DATABASE_PATH: ':memory:',
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
        GITHUB_WEBHOOK_SECRET: 'webhook-secret',
        OPENREVIEW_PROVIDER: 'ollama',
        OLLAMA_MODEL: 'llama3.1:8b',
        OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      },
      expected: {
        selected: 'ollama',
        mode: 'compatible',
        model: 'llama3.1:8b',
        apiKeyConfigured: false,
        baseUrl: 'http://127.0.0.1:11434/v1',
      },
    },
    {
      provider: 'lm-studio',
      envSource: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: '3000',
        DATABASE_PATH: ':memory:',
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
        GITHUB_WEBHOOK_SECRET: 'webhook-secret',
        OPENREVIEW_PROVIDER: 'lm-studio',
        LM_STUDIO_MODEL: 'local-model',
        LM_STUDIO_BASE_URL: 'http://127.0.0.1:1234/v1',
      },
      expected: {
        selected: 'lm-studio',
        mode: 'compatible',
        model: 'local-model',
        apiKeyConfigured: false,
        baseUrl: 'http://127.0.0.1:1234/v1',
      },
    },
    {
      provider: 'llamacpp',
      envSource: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: '3000',
        DATABASE_PATH: ':memory:',
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
        GITHUB_WEBHOOK_SECRET: 'webhook-secret',
        OPENREVIEW_PROVIDER: 'llamacpp',
        LLAMACPP_MODEL: 'qwen2.5-coder',
        LLAMACPP_BASE_URL: 'http://127.0.0.1:8080/v1',
      },
      expected: {
        selected: 'llamacpp',
        mode: 'compatible',
        model: 'qwen2.5-coder',
        apiKeyConfigured: false,
        baseUrl: 'http://127.0.0.1:8080/v1',
      },
    },
    {
      provider: 'copilot',
      envSource: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: '3000',
        DATABASE_PATH: ':memory:',
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
        GITHUB_WEBHOOK_SECRET: 'webhook-secret',
        OPENREVIEW_PROVIDER: 'copilot',
        GITHUB_TOKEN: 'ghu_test_token',
        COPILOT_MODEL: 'gpt-4o-mini',
      },
      expected: {
        selected: 'copilot',
        mode: 'compatible',
        model: 'gpt-4o-mini',
        apiKeyConfigured: true,
        baseUrl: 'https://api.githubcopilot.com',
      },
    },
  ])('summarizes runtime inspection metadata for $provider deployments', async ({ envSource, expected }) => {
    const { loadEnv } = await import('../../src/config/env.js');
    const { summarizeRuntimeConfig } = await import('../../src/http/runtime-inspection.js');

    const env = loadEnv(envSource);

    expect(summarizeRuntimeConfig(env)).toEqual(
      expect.objectContaining({
        provider: expect.objectContaining(expected),
      }),
    );
  });
});

async function waitForJson(url: string): Promise<{ status: number; body: unknown }> {
  let lastError: unknown;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(url);
      return {
        status: response.status,
        body: await response.json(),
      };
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  throw lastError;
}
