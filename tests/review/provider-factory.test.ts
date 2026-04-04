import { describe, expect, it, vi } from 'vitest';

import { loadEnv } from '../../src/config/env.js';
import { createReviewProviderFromEnv } from '../../src/review/provider-factory.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import type { ReviewRequest } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

function makeProviderSelectionEnv(overrides: Record<string, string>): ReturnType<typeof loadEnv> {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    PORT: '3000',
    DATABASE_PATH: ':memory:',
    GITHUB_APP_ID: '12345',
    GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
    GITHUB_WEBHOOK_SECRET: 'webhook-secret',
    GITHUB_API_BASE_URL: 'https://api.github.com',
    OPENREVIEW_PROVIDER: 'openrouter',
    OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1/chat/completions',
    OPENROUTER_API_KEY: 'or-test-secret',
    OPENROUTER_MODEL: 'openrouter/test-model',
    OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
    OPENAI_COMPAT_API_KEY: 'sk-test-secret',
    OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
    OPENAI_COMPAT_PROVIDER_NAME: 'openai-compatible',
    ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
    ANTHROPIC_API_KEY: 'anthropic-test-secret',
    ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
    ANTHROPIC_VERSION: '2023-06-01',
    ...overrides,
  });
}

const reviewRequest: ReviewRequest = {
  repository: 'octo-org/openreview-fixtures',
  pullRequestNumber: 42,
  headSha: 'abc123def456',
  title: 'Tighten webhook signature verification',
  body: 'Adds stricter signature checks before scheduling reviews.',
  diff: '@@ -20,4 +20,8 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
  files: [
    {
      path: 'src/github/webhook-handler.ts',
      additions: 4,
      deletions: 1,
    },
  ],
};

describe('provider factory contracts', () => {
  it('preserves the OpenRouter path as the default provider selection', () => {
    const env = makeTestEnv();
    const provider = createReviewProviderFromEnv({ env });

    expect(provider.name).toBe('openrouter');
    expect(provider.model).toBe(env.OPENROUTER_MODEL);
  });

  it('constructs the OpenAI-compatible adapter from the selected provider env and normalizes results', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  outcome: 'success',
                  summary: 'Found one high-risk issue in the webhook path.',
                  findings: [
                    {
                      path: 'src/github/webhook-handler.ts',
                      line: 27,
                      severity: 'high',
                      title: 'Signature validation can be bypassed',
                      body: 'The raw body must be part of the signature verification input.',
                    },
                  ],
                }),
              },
            },
          ],
          usage: {
            prompt_tokens: 123,
            completion_tokens: 45,
            total_tokens: 168,
          },
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    );

    const env = makeTestEnv({
      OPENREVIEW_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_PROVIDER_NAME: 'openai',
    });
    const provider = createReviewProviderFromEnv({ env, fetch: fetchMock });

    expect(provider.name).toBe('openai');
    expect(provider.model).toBe(env.OPENAI_COMPAT_MODEL);

    const result = await provider.review({
      request: reviewRequest,
      prompt: buildReviewPrompt(reviewRequest),
    });

    expect(result).toEqual({
      outcome: 'success',
      summary: 'Found one high-risk issue in the webhook path.',
      findings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 27,
          severity: 'high',
          title: 'Signature validation can be bypassed',
          body: 'The raw body must be part of the signature verification input.',
        },
      ],
      diagnostics: {
        provider: 'openai',
        model: env.OPENAI_COMPAT_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          promptTokens: 123,
          completionTokens: 45,
          totalTokens: 168,
        },
      },
    });

    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    const [url, requestInit] = firstCall!;
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(requestInit?.headers).toMatchObject({
      authorization: `Bearer ${env.OPENAI_COMPAT_API_KEY}`,
      'content-type': 'application/json',
    });
  });

  it('constructs the Anthropic adapter from the selected provider env and normalizes native content blocks', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                outcome: 'success',
                summary: 'Found one high-risk issue in the webhook path.',
                findings: [
                  {
                    path: 'src/github/webhook-handler.ts',
                    line: 27,
                    severity: 'high',
                    title: 'Signature validation can be bypassed',
                    body: 'The raw body must be part of the signature verification input.',
                  },
                ],
              }),
            },
          ],
          usage: {
            input_tokens: 123,
            output_tokens: 45,
          },
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    );

    const env = makeTestEnv({
      OPENREVIEW_PROVIDER: 'anthropic',
      ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
    });
    const provider = createReviewProviderFromEnv({ env, fetch: fetchMock });

    expect(provider.name).toBe('anthropic');
    expect(provider.model).toBe(env.ANTHROPIC_MODEL);

    const result = await provider.review({
      request: reviewRequest,
      prompt: buildReviewPrompt(reviewRequest),
    });

    expect(result).toEqual({
      outcome: 'success',
      summary: 'Found one high-risk issue in the webhook path.',
      findings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 27,
          severity: 'high',
          title: 'Signature validation can be bypassed',
          body: 'The raw body must be part of the signature verification input.',
        },
      ],
      diagnostics: {
        provider: 'anthropic',
        model: env.ANTHROPIC_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          promptTokens: 123,
          completionTokens: 45,
        },
      },
    });

    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    const [url, requestInit] = firstCall!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(requestInit?.headers).toMatchObject({
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': env.ANTHROPIC_VERSION,
      'content-type': 'application/json',
    });
  });

  it.each([
    {
      provider: 'ollama',
      overrides: {
        OPENREVIEW_PROVIDER: 'ollama' as const,
        OLLAMA_MODEL: 'llama3.1:8b',
        OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      },
      expectedName: 'ollama',
      expectedModel: 'llama3.1:8b',
    },
    {
      provider: 'lm-studio',
      overrides: {
        OPENREVIEW_PROVIDER: 'lm-studio' as const,
        LM_STUDIO_MODEL: 'local-model',
        LM_STUDIO_BASE_URL: 'http://127.0.0.1:1234/v1',
      },
      expectedName: 'lm-studio',
      expectedModel: 'local-model',
    },
    {
      provider: 'llamacpp',
      overrides: {
        OPENREVIEW_PROVIDER: 'llamacpp' as const,
        LLAMACPP_MODEL: 'qwen2.5-coder',
        LLAMACPP_BASE_URL: 'http://127.0.0.1:8080/v1',
      },
      expectedName: 'llamacpp',
      expectedModel: 'qwen2.5-coder',
    },
  ])('selects the $provider local runtime through the compatible adapter surface', ({ overrides, expectedName, expectedModel }) => {
    const env = makeProviderSelectionEnv(overrides);

    const provider = createReviewProviderFromEnv({ env });

    expect(provider.name).toBe(expectedName);
    expect(provider.model).toBe(expectedModel);
  });

  it('selects the copilot provider directly with its configured model', () => {
    const env = makeProviderSelectionEnv({
      OPENREVIEW_PROVIDER: 'copilot',
      GITHUB_TOKEN: 'ghu_test_token',
      COPILOT_MODEL: 'gpt-4o-mini',
    });

    const provider = createReviewProviderFromEnv({ env });

    expect(provider.name).toBe('copilot');
    expect(provider.model).toBe('gpt-4o-mini');
  });
});
