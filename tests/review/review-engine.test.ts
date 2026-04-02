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

    await expect(engine.review(reviewRequest)).resolves.toEqual({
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
    });
  });

  it('redacts provider failures into stable diagnostics without leaking BYOK credentials', async () => {
    const provider = {
      review: vi.fn().mockRejectedValue(new Error('401 from OpenRouter for or-test-secret')),
    };

    const engine = createReviewEngine(provider);

    await expect(engine.review(reviewRequest)).resolves.toEqual({
      outcome: 'failure',
      summary: 'OpenReview could not complete the review.',
      findings: [],
      diagnostics: {
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'Provider request failed',
      },
    });
  });
});
