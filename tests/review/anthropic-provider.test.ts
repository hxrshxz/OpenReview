import { describe, expect, it, vi } from 'vitest';

import { createAnthropicProvider } from '../../src/review/anthropic-provider.js';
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

describe('anthropic provider contracts', () => {
  it('calls Anthropic Messages API with BYOK config and returns normalized diagnostics on success', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'msg_123',
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_123',
              name: 'emit_review_result',
              input: {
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
              },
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
    const provider = createAnthropicProvider({
      env,
      fetch: fetchMock,
      timeoutMs: 500,
      maxRetries: 0,
    });

    const result = await provider.review({
      request: reviewRequest,
      prompt: buildReviewPrompt(reviewRequest),
    });

    const prompt = buildReviewPrompt(reviewRequest);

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

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    const [url, requestInit] = firstCall!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(requestInit?.method).toBe('POST');
    expect(requestInit?.headers).toMatchObject({
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': env.ANTHROPIC_VERSION,
      'content-type': 'application/json',
    });

    const body = JSON.parse(String(requestInit?.body)) as {
      model: string;
      max_tokens: number;
      system: string;
      messages: Array<{ role: string; content: string }>;
      tool_choice: { type: string; name: string };
      tools: Array<{
        name: string;
        description: string;
        input_schema: unknown;
      }>;
    };

    expect(body.model).toBe(env.ANTHROPIC_MODEL);
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.system).toContain('You are OpenReview, a senior code reviewer');
    expect(body.tool_choice).toEqual({
      type: 'tool',
      name: 'emit_review_result',
    });
    expect(body.tools).toEqual([
      {
        name: 'emit_review_result',
        description: expect.stringContaining('Return the final review result'),
        input_schema: prompt.structuredOutput.anthropic,
      },
    ]);
    expect(body.messages).toEqual([
      expect.objectContaining({
        role: 'user',
        content: expect.stringContaining(reviewRequest.diff),
      }),
    ]);
  });

  it('degrades malformed Anthropic output into a neutral result with redacted diagnostics', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [
            {
              type: 'tool_use',
              id: 'toolu_456',
              name: 'emit_review_result',
              input: {
                summary: 'oops',
              },
            },
          ],
          usage: {
            input_tokens: 50,
            output_tokens: 30,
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

    const env = makeTestEnv({ OPENREVIEW_PROVIDER: 'anthropic' });
    const provider = createAnthropicProvider({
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
        provider: 'anthropic',
        model: env.ANTHROPIC_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          promptTokens: 50,
          completionTokens: 30,
        },
        errorCode: 'PROVIDER_RESPONSE_INVALID',
        message: 'Provider returned malformed review output',
        warnings: ['Anthropic response was not valid ReviewResult JSON'],
      },
    });
    expect(JSON.stringify(result)).not.toContain(env.ANTHROPIC_API_KEY);
  });

  it('degrades when Anthropic returns valid JSON text without the forced tool block', async () => {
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
            input_tokens: 50,
            output_tokens: 30,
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

    const env = makeTestEnv({ OPENREVIEW_PROVIDER: 'anthropic' });
    const provider = createAnthropicProvider({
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
        provider: 'anthropic',
        model: env.ANTHROPIC_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          promptTokens: 50,
          completionTokens: 30,
        },
        errorCode: 'PROVIDER_RESPONSE_INVALID',
        message: 'Provider returned malformed review output',
        warnings: ['Anthropic response was not valid ReviewResult JSON'],
      },
    });
  });

  it('returns a stable config failure when ANTHROPIC_API_KEY is missing', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const env = makeTestEnv({ OPENREVIEW_PROVIDER: 'anthropic' });

    const provider = createAnthropicProvider({
      env: {
        ANTHROPIC_API_KEY: '',
        ANTHROPIC_MODEL: env.ANTHROPIC_MODEL,
        ANTHROPIC_BASE_URL: env.ANTHROPIC_BASE_URL,
        ANTHROPIC_VERSION: env.ANTHROPIC_VERSION,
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
        provider: 'anthropic',
        model: env.ANTHROPIC_MODEL,
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'Anthropic configuration is invalid',
        warnings: ['Missing ANTHROPIC_API_KEY'],
      },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
