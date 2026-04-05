import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { buildServerRuntime } from '../../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { makeTestEnv, TEST_ADMIN_TOKEN } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M005/S04 feedback learning contracts', () => {
  it('records explicit PR feedback, reuses it in a later review request, and exposes the bounded state through admin inspection safely', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (request): Promise<ReviewResult> => {
        expect(request).toEqual(
          expect.objectContaining({
            reviewPolicy: expect.objectContaining({
              instructions: 'Focus on correctness.',
            }),
            feedbackContext: expect.objectContaining({
              entries: expect.arrayContaining([
                expect.objectContaining({ category: 'false_positive' }),
              ]),
            }),
          }),
        );
        expect((request as { feedbackContext?: { entries?: Array<{ category?: string; findingPath?: string; reason?: string }> } }).feedbackContext?.entries).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              category: 'false_positive',
              findingPath: 'src/github/webhook-handler.ts',
              reason:
                'Raw body verification already happens upstream <script>alert(1)</script>',
            }),
          ]),
        );
        expect((request as { reviewPolicy?: { instructions?: string } }).reviewPolicy?.instructions).not.toContain(
          'Raw body verification already happens upstream <script>alert(1)</script>',
        );

        return {
          outcome: 'neutral',
          summary: 'Feedback context fixture.',
          findings: [],
        };
      }),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'feedback learning fixture',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([
            { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
          ]),
          getPullRequestDiff: vi.fn().mockResolvedValue(
            'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts\n@@ -1 +1 @@\n-a\n+b\n',
          ),
          getRepositoryContent: vi.fn().mockResolvedValue('instructions: Focus on correctness.'),
        }),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          listIssueComments: vi.fn().mockResolvedValue([]),
          createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          createReviewComment: vi.fn().mockResolvedValue({ id: 'inline_1' }),
          deleteReviewComment: vi.fn().mockResolvedValue(undefined),
        }),
      },
      reviewEngine,
    });

    try {
      const feedbackBody = JSON.stringify({
        action: 'created',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        issue: {
          number: 42,
          pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
        },
        comment: {
          body: '/openreview feedback false-positive path src/github/webhook-handler.ts line 25 reason Raw body verification already happens upstream <script>alert(1)</script>',
        },
      });

      const feedbackResponse = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m005-s04-feedback-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, feedbackBody),
        },
        payload: feedbackBody,
      });

      expect(feedbackResponse.statusCode).toBe(202);
      expect(feedbackResponse.json()).toEqual({
        accepted: true,
        status: 'recorded',
      });
      expect(reviewEngine.review).not.toHaveBeenCalled();

      const reviewBody = JSON.stringify({
        action: 'opened',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        pull_request: {
          number: 42,
          head: { sha: 'abc123def456' },
        },
      });

      const reviewResponse = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-m005-s04-review-002',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, reviewBody),
        },
        payload: reviewBody,
      });

      expect(reviewResponse.statusCode).toBe(202);
      expect(reviewEngine.review).toHaveBeenCalledTimes(1);

      const overview = await runtime.app.inject({ method: 'GET', url: '/admin/api/overview', headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` } });
      expect(overview.statusCode).toBe(200);
      expect(overview.json()).toEqual(
        expect.objectContaining({
          recentFeedback: [
            expect.objectContaining({
              repository: 'octo-org/openreview-fixtures',
              pullRequestNumber: 42,
              category: 'false_positive',
              findingPath: 'src/github/webhook-handler.ts',
              findingLine: 25,
            }),
          ],
        }),
      );

      const adminHtml = await runtime.app.inject({ method: 'GET', url: '/admin', headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` } });
      expect(adminHtml.statusCode).toBe(200);
      expect(adminHtml.body).toContain('Recent feedback');
      expect(adminHtml.body).toContain('false_positive');
      expect(adminHtml.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(adminHtml.body).not.toContain('<script>alert(1)</script>');
    } finally {
      await runtime.close();
    }
  });

  it('records feedback on issue comments without PR head lookup and keeps redelivery idempotent', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'neutral',
        summary: 'Should not run for feedback-only comments.',
        findings: [],
      })),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          title: 'PR 42',
          body: 'feedback learning fixture',
          headSha: 'abc123def456',
        }),
        listPullRequestFiles: vi.fn().mockResolvedValue([]),
        getPullRequestDiff: vi.fn().mockResolvedValue('diff --git a/a b/a\n'),
        getRepositoryContent: vi.fn().mockResolvedValue('instructions: Focus on correctness.'),
      }),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory,
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          listIssueComments: vi.fn().mockResolvedValue([]),
          createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          createReviewComment: vi.fn().mockResolvedValue({ id: 'inline_1' }),
          deleteReviewComment: vi.fn().mockResolvedValue(undefined),
        }),
      },
      reviewEngine,
    });

    try {
      const feedbackBody = JSON.stringify({
        action: 'created',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        issue: {
          number: 42,
          pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
        },
        comment: {
          body: '/openreview feedback helpful reason this walkthrough was concise',
        },
      });

      const first = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m005-s04-feedback-idempotent-003',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, feedbackBody),
        },
        payload: feedbackBody,
      });

      const second = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m005-s04-feedback-idempotent-003',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, feedbackBody),
        },
        payload: feedbackBody,
      });

      expect(first.statusCode).toBe(202);
      expect(first.json()).toEqual({ accepted: true, status: 'recorded' });
      expect(second.statusCode).toBe(202);
      expect(second.json()).toEqual({ accepted: true, status: 'recorded' });
      expect(installationClientFactory.createInstallationClient).not.toHaveBeenCalled();
      expect(reviewEngine.review).not.toHaveBeenCalled();

      const overview = await runtime.app.inject({ method: 'GET', url: '/admin/api/overview', headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` } });
      expect(overview.json()).toEqual(
        expect.objectContaining({
          recentFeedback: [
            expect.objectContaining({
              category: 'helpful',
              reason: 'this walkthrough was concise',
            }),
          ],
        }),
      );
      expect(overview.json()).toEqual(
        expect.objectContaining({
          recentFeedback: [
            expect.objectContaining({
              category: 'helpful',
              reason: 'this walkthrough was concise',
            }),
          ],
        }),
      );
    } finally {
      await runtime.close();
    }
  });
});
