import { describe, expect, it, vi } from 'vitest';

import { createReviewProviderFromEnv } from '../../src/review/provider-factory.js';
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
});
