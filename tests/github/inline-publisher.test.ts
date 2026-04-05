import { describe, expect, it, vi } from 'vitest';

import { createInlineFindingPublisher } from '../../src/github/inline-publisher.js';

describe('inline publisher contracts', () => {
  it('publishes diff-mapped findings as inline comments and reports the published anchors', async () => {
    const client = {
      createReviewComment: vi.fn().mockResolvedValue({ id: 'review_comment_1' }),
    };
    const publisher = createInlineFindingPublisher({ client });

    await expect(
      publisher.publish({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
        reviewRequest: {
          repository: 'octo-org/openreview-fixtures',
          pullRequestNumber: 42,
          headSha: 'abc123def456',
          title: 'Tighten webhook signature verification',
          body: 'Adds stricter signature checks before scheduling reviews.',
          diff: [
            'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
            '--- a/src/github/webhook-handler.ts',
            '+++ b/src/github/webhook-handler.ts',
            '@@ -24,2 +24,4 @@',
            ' const verified = verify(signature);',
            '+const accepted = verifySignature(signature, rawBody);',
            '+return accepted;',
            ' }',
          ].join('\n'),
        },
        reviewResult: {
          outcome: 'success',
          summary: 'Found one high-risk issue in the webhook path.',
          findings: [
            {
              path: 'src/github/webhook-handler.ts',
              line: 25,
              severity: 'high',
              title: 'Signature validation can be bypassed',
              body: 'The raw body must be part of the signature verification input.',
            },
          ],
        },
      }),
    ).resolves.toEqual({
      status: 'published',
      inlineComments: [
        {
          commentId: 'review_comment_1',
          path: 'src/github/webhook-handler.ts',
          line: 25,
        },
      ],
      unmappedFindings: [],
      failedComments: [],
    });
    expect(client.createReviewComment).toHaveBeenCalledTimes(1);
  });

  it('degrades unmappable findings into explicit partial diagnostics instead of silently dropping them', async () => {
    const client = {
      createReviewComment: vi.fn(),
    };
    const publisher = createInlineFindingPublisher({ client });

    await expect(
      publisher.publish({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
        reviewRequest: {
          repository: 'octo-org/openreview-fixtures',
          pullRequestNumber: 42,
          headSha: 'abc123def456',
          title: 'Tighten webhook signature verification',
          body: 'Adds stricter signature checks before scheduling reviews.',
          diff: [
            'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
            '--- a/src/github/webhook-handler.ts',
            '+++ b/src/github/webhook-handler.ts',
            '@@ -24,2 +24,4 @@',
            ' const verified = verify(signature);',
            '+const accepted = verifySignature(signature, rawBody);',
            '+return accepted;',
            ' }',
          ].join('\n'),
        },
        reviewResult: {
          outcome: 'success',
          summary: 'Found one issue outside the diff.',
          findings: [
            {
              path: 'src/github/webhook-handler.ts',
              line: 999,
              severity: 'medium',
              title: 'Finding line is outside the current diff hunk',
              body: 'OpenReview should surface unmapped findings explicitly.',
            },
          ],
        },
      }),
    ).resolves.toEqual({
      status: 'partial',
      inlineComments: [],
      unmappedFindings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 999,
          title: 'Finding line is outside the current diff hunk',
        },
      ],
      failedComments: [],
      diagnostics: {
        errorCode: 'INLINE_FINDING_UNMAPPED',
        message: '1 finding(s) could not be mapped to the current pull request diff.',
      },
    });
    expect(client.createReviewComment).not.toHaveBeenCalled();
  });

  it('renders GitHub suggestion blocks only for mapped high-confidence findings', async () => {
    const client = {
      createReviewComment: vi.fn()
        .mockResolvedValueOnce({ id: 'review_comment_1' })
        .mockResolvedValueOnce({ id: 'review_comment_2' }),
    };
    const publisher = createInlineFindingPublisher({ client });

    await publisher.publish({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
        title: 'Tighten webhook signature verification',
        body: 'Adds stricter signature checks before scheduling reviews.',
        diff: [
          'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
          '--- a/src/github/webhook-handler.ts',
          '+++ b/src/github/webhook-handler.ts',
          '@@ -24,3 +24,5 @@',
          ' const verified = verify(signature);',
          '+const accepted = verifySignature(signature, rawBody);',
          '+return accepted;',
          '+auditAccepted(signature);',
          ' }',
        ].join('\n'),
      },
      reviewResult: {
        outcome: 'success',
        summary: 'Found two issues in the webhook path.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 25,
            severity: 'high',
            title: 'Signature validation can be bypassed',
            body: 'The raw body must be part of the signature verification input.',
            confidence: 'high',
            suggestion: 'const accepted = verifySignature(signature, rawBody);',
          },
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'medium',
            title: 'Audit event is missing structured context',
            body: 'Keep the recommendation descriptive when confidence is not high.',
            confidence: 'medium',
            suggestion: 'auditAccepted({ signature, accepted });',
          },
        ],
      } as any,
    });

    expect(client.createReviewComment).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        body: expect.stringContaining('```suggestion\nconst accepted = verifySignature(signature, rawBody);\n```'),
      }),
    );
    expect(client.createReviewComment).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        body: expect.not.stringContaining('```suggestion'),
      }),
    );
  });
});
