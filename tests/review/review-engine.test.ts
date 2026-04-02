import { describe, expect, it, vi } from 'vitest';

import { createReviewEngine, type ReviewRequest } from '../../src/review/review-engine.js';

const reviewRequest: ReviewRequest = {
  repository: 'octo-org/openreview-fixtures',
  pullRequestNumber: 42,
  headSha: 'abc123def456',
  title: 'Tighten webhook signature verification',
  body: 'Adds stricter signature checks before scheduling reviews.',
  diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
};

describe('review-engine slice contract', () => {
  it('returns canonical bug/risk findings for a normalized review request', async () => {
    const provider = {
      name: 'stub-provider',
      model: 'stub-model',
      review: vi.fn().mockResolvedValue({
        outcome: 'success',
        summary: 'Found one high-risk issue in the webhook path.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'high',
            title: 'Signature validation can be bypassed',
            body: 'The review engine should surface canonical findings with file and line context.',
          },
        ],
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'success',
      summary: 'Found one high-risk issue in the webhook path.',
      findings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 27,
          severity: 'high',
          title: 'Signature validation can be bypassed',
          body: 'The review engine should surface canonical findings with file and line context.',
        },
      ],
      diagnostics: {
        provider: 'stub-provider',
        model: 'stub-model',
      },
    });

    expect(provider.review).toHaveBeenCalledWith({
      request: reviewRequest,
      prompt: expect.objectContaining({
        responseSchema: expect.stringContaining('Return exactly one JSON object'),
        system: expect.stringContaining('focused on high-signal bug and risk detection'),
        user: expect.stringContaining(reviewRequest.diff),
      }),
    });
  });

  it('fails closed when the request payload is invalid and never calls the provider', async () => {
    const provider = {
      name: 'stub-provider',
      model: 'stub-model',
      review: vi.fn(),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review({
      ...reviewRequest,
      diff: '',
    });

    expect(result).toEqual({
      outcome: 'failure',
      summary: 'OpenReview could not review the pull request payload.',
      findings: [],
      diagnostics: {
        provider: 'stub-provider',
        model: 'stub-model',
        errorCode: 'REVIEW_REQUEST_INVALID',
        message: 'Review request failed validation',
      },
    });
    expect(provider.review).not.toHaveBeenCalled();
  });

  it('redacts provider failures into stable diagnostics without leaking BYOK credentials', async () => {
    const provider = {
      name: 'openrouter',
      model: 'openrouter/test-model',
      review: vi.fn().mockRejectedValue(new Error('401 from OpenRouter for or-test-secret')),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'failure',
      summary: 'OpenReview could not complete the review.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: 'openrouter/test-model',
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'Provider request failed',
      },
    });
    expect(JSON.stringify(result)).not.toContain('or-test-secret');
  });

  it('degrades malformed provider output into a neutral review result with diagnostics', async () => {
    const provider = {
      name: 'openrouter',
      model: 'openrouter/test-model',
      review: vi.fn().mockResolvedValue({
        summary: 'Missing canonical fields',
        findings: [],
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'neutral',
      summary: 'OpenReview completed with degraded provider output.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: 'openrouter/test-model',
        errorCode: 'PROVIDER_RESPONSE_INVALID',
        message: 'Provider returned malformed review output',
        warnings: ['Review result did not match the canonical contract'],
      },
    });
  });
});
