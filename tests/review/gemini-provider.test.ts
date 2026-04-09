import { describe, expect, it, vi } from 'vitest';

import { createGeminiProvider } from '../../src/review/gemini-provider.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import type { ReviewRequest } from '../../src/review/review-engine.js';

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

describe('gemini provider contracts', () => {
  it('sends canonical JSON schema config and returns normalized diagnostics on success', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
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
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 123,
            candidatesTokenCount: 45,
            totalTokenCount: 168,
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

    const env = {
      GEMINI_API_KEY: 'gemini-test-secret',
      GEMINI_MODEL: 'gemini-2.5-pro',
    };
    const provider = createGeminiProvider({
      env,
      fetch: fetchMock,
      timeoutMs: 500,
      maxRetries: 0,
    });

    const prompt = buildReviewPrompt(reviewRequest);
    const result = await provider.review({
      request: reviewRequest,
      prompt,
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
        provider: 'gemini',
        model: env.GEMINI_MODEL,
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
    expect(url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent`,
    );
    expect(requestInit?.method).toBe('POST');
    expect(requestInit?.headers).toMatchObject({
      'Content-Type': 'application/json',
      'x-goog-api-key': env.GEMINI_API_KEY,
    });

    const body = JSON.parse(String(requestInit?.body)) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ parts: Array<{ text: string }> }>;
      generationConfig: {
        temperature: number;
        responseMimeType: string;
        responseJsonSchema: unknown;
      };
    };

    expect(body.systemInstruction.parts[0]?.text).toContain(
      'You are OpenReview, a senior code reviewer',
    );
    expect(body.contents[0]?.parts[0]?.text).toContain(reviewRequest.diff);
    expect(body.generationConfig).toEqual({
      temperature: 0,
      responseMimeType: 'application/json',
      responseJsonSchema: prompt.structuredOutput.gemini,
    });
    expect(body.generationConfig).not.toHaveProperty('responseSchema');
    expect(body.generationConfig.responseJsonSchema).toMatchObject({
      type: 'object',
      propertyOrdering: [
        'summary',
        'walkthroughSummary',
        'riskSummary',
        'prComplexity',
        'findings',
        'outcome',
      ],
      properties: {
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              line: { type: 'integer' },
              severity: { type: 'string' },
            },
          },
        },
      },
    });
  });

  it('degrades malformed Gemini output into a neutral result with redacted diagnostics', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n{"summary":"oops"}\n```',
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 50,
            candidatesTokenCount: 30,
            totalTokenCount: 80,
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

    const env = {
      GEMINI_API_KEY: 'gemini-test-secret',
      GEMINI_MODEL: 'gemini-2.5-flash',
    };
    const provider = createGeminiProvider({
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
        provider: 'gemini',
        model: env.GEMINI_MODEL,
        latencyMs: expect.any(Number),
        usage: {
          promptTokens: 50,
          completionTokens: 30,
          totalTokens: 80,
        },
        errorCode: 'PROVIDER_RESPONSE_INVALID',
        message: 'Provider returned malformed review output',
        warnings: ['Gemini response was not valid ReviewResult JSON'],
      },
    });
    expect(JSON.stringify(result)).not.toContain(env.GEMINI_API_KEY);
  });

  it('returns a stable config failure when GEMINI_API_KEY is missing', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const env = {
      GEMINI_API_KEY: 'gemini-test-secret',
      GEMINI_MODEL: 'gemini-2.5-flash',
    };

    const provider = createGeminiProvider({
      env: {
        GEMINI_API_KEY: '',
        GEMINI_MODEL: env.GEMINI_MODEL,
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
        provider: 'gemini',
        model: env.GEMINI_MODEL,
        errorCode: 'PROVIDER_CONFIG_INVALID',
        message: 'Gemini configuration is invalid',
        warnings: ['Missing GEMINI_API_KEY'],
      },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
