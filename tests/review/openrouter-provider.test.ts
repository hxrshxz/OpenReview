import { describe, expect, it, vi } from 'vitest';

import { createOpenRouterProvider } from '../../src/review/openrouter-provider.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import type { ReviewRequest } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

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

describe('openrouter provider contracts', () => {
  it('calls OpenRouter with the BYOK model and returns normalized diagnostics on success', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'gen-123',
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

    const env = makeTestEnv();
    const provider = createOpenRouterProvider({
      env,
      fetch: fetchMock,
      timeoutMs: 500,
      maxRetries: 0,
    });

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
        provider: 'openrouter',
        model: env.OPENROUTER_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          promptTokens: 123,
          completionTokens: 45,
          totalTokens: 168,
        },
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    const [url, requestInit] = firstCall!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(requestInit?.method).toBe('POST');
    expect(requestInit?.headers).toMatchObject({
      authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      'content-type': 'application/json',
    });

    const body = JSON.parse(String(requestInit?.body)) as {
      model: string;
      temperature: number;
      messages: Array<{ role: string; content: string }>;
      response_format?: unknown;
    };

    expect(body.model).toBe(env.OPENROUTER_MODEL);
    expect(body.temperature).toBe(0);
    expect(body.response_format).toBeUndefined();
    expect(body.messages).toEqual([
      expect.objectContaining({
        role: 'system',
        content: expect.stringContaining('You are OpenReview, a senior code reviewer'),
      }),
      expect.objectContaining({
        role: 'user',
        content: expect.stringContaining(reviewRequest.diff),
      }),
    ]);
  });

  it('degrades malformed provider output into a neutral result with redacted diagnostics', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '```json\n{"summary":"oops"}\n```',
              },
            },
          ],
          usage: {
            total_tokens: 80,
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

    const env = makeTestEnv();
    const provider = createOpenRouterProvider({
      env,
      fetch: fetchMock,
      timeoutMs: 500,
      maxRetries: 0,
    });

    const result = await provider.review({
      request: reviewRequest,
      prompt: buildReviewPrompt(reviewRequest),
    });

    expect(result).toEqual({
      outcome: 'neutral',
      summary: 'OpenReview completed with degraded provider output.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: env.OPENROUTER_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          totalTokens: 80,
        },
        errorCode: 'PROVIDER_RESPONSE_INVALID',
        message: 'Provider returned malformed review output',
        warnings: ['OpenRouter response was not valid ReviewResult JSON'],
      },
    });
    expect(JSON.stringify(result)).not.toContain(env.OPENROUTER_API_KEY);
  });

  it('degrades model-authored failure outcomes into malformed provider output', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  outcome: 'failure',
                  summary: 'The model wants the engine to fail closed.',
                  findings: [],
                  diagnostics: {
                    errorCode: 'PROVIDER_REQUEST_FAILED',
                    message: 'fabricated failure',
                  },
                }),
              },
            },
          ],
          usage: {
            total_tokens: 80,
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

    const env = makeTestEnv();
    const provider = createOpenRouterProvider({
      env,
      fetch: fetchMock,
      timeoutMs: 500,
      maxRetries: 0,
    });

    const result = await provider.review({
      request: reviewRequest,
      prompt: buildReviewPrompt(reviewRequest),
    });

    expect(result).toEqual({
      outcome: 'neutral',
      summary: 'OpenReview completed with degraded provider output.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: env.OPENROUTER_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          totalTokens: 80,
        },
        errorCode: 'PROVIDER_RESPONSE_INVALID',
        message: 'Provider returned malformed review output',
        warnings: ['OpenRouter response was not valid ReviewResult JSON'],
      },
    });
  });

  it('returns a stable config failure when OPENROUTER_API_KEY is missing', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const env = makeTestEnv();

    const provider = createOpenRouterProvider({
      env: {
        OPENROUTER_API_KEY: '',
        ...(env.OPENROUTER_MODEL ? { OPENROUTER_MODEL: env.OPENROUTER_MODEL } : {}),
        OPENROUTER_BASE_URL: env.OPENROUTER_BASE_URL,
      },
      fetch: fetchMock,
      timeoutMs: 500,
      maxRetries: 0,
    });

    const result = await provider.review({
      request: reviewRequest,
      prompt: buildReviewPrompt(reviewRequest),
    });

    expect(result).toEqual({
      outcome: 'failure',
      summary: 'OpenReview could not complete the review.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: env.OPENROUTER_MODEL,
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'OpenRouter configuration is invalid',
        warnings: ['Missing OPENROUTER_API_KEY'],
      },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
