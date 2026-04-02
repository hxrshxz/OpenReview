import { describe, expect, it } from 'vitest';

import { createInlineFindingPublisher } from '../../src/github/inline-publisher.js';

describe('inline publisher contracts', () => {
  it('publishes diff-mapped findings as inline comments and reports the published anchors', async () => {
    const publisher = createInlineFindingPublisher();

    await expect(
      publisher.publish({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
        reviewResult: {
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
      }),
    ).resolves.toEqual({
      status: 'published',
      inlineComments: [
        {
          commentId: expect.any(String),
          path: 'src/github/webhook-handler.ts',
          line: 27,
        },
      ],
      unmappedFindings: [],
    });
  });

  it('degrades unmappable findings into explicit partial diagnostics instead of silently dropping them', async () => {
    const publisher = createInlineFindingPublisher();

    await expect(
      publisher.publish({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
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
      diagnostics: {
        errorCode: 'INLINE_FINDING_UNMAPPED',
        message: 'One or more findings could not be mapped to the current pull request diff.',
      },
    });
  });
});
