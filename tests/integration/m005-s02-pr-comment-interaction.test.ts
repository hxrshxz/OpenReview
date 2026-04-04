import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { buildServerRuntime } from '../../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M005/S02 PR comment interaction contracts', () => {
  it('routes a bounded freeform PR comment through the shared issue-comment flow and exposes the parsed interaction intent in the review request', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'Freeform interaction fixture.',
        findings: [],
      })),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'comment interaction fixture',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([
            { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
          ]),
          getPullRequestDiff: vi.fn().mockResolvedValue('diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts\n@@ -1 +1 @@\n-a\n+b\n'),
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
      const body = JSON.stringify({
        action: 'created',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        issue: {
          number: 42,
          pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
        },
        comment: {
          body: 'OpenReview, please explain the latest findings',
        },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m005-s02-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(reviewEngine.review).toHaveBeenCalledWith(
        expect.objectContaining({
          interactionIntent: expect.objectContaining({
            intent: 'explain',
            triggerSource: 'command',
          }),
        }),
      );
    } finally {
      await runtime.close();
    }
  });

  it('returns the ignored HTTP contract for ordinary discussion comments that mention a keyword without directing the bot', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'Should not run.',
        findings: [],
      })),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn(),
          listPullRequestFiles: vi.fn(),
          getPullRequestDiff: vi.fn(),
          getRepositoryContent: vi.fn(),
        }),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn(),
          updateCheckRun: vi.fn(),
          listIssueComments: vi.fn(),
          createIssueComment: vi.fn(),
          updateIssueComment: vi.fn(),
          createReviewComment: vi.fn(),
          deleteReviewComment: vi.fn(),
        }),
      },
      reviewEngine,
    });

    try {
      const body = JSON.stringify({
        action: 'created',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        issue: {
          number: 42,
          pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
        },
        comment: {
          body: 'I can explain the latest findings in standup',
        },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m005-s02-ignored-002',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        accepted: true,
        status: 'ignored',
      });
      expect(reviewEngine.review).not.toHaveBeenCalled();
    } finally {
      await runtime.close();
    }
  });

  it('returns the ignored HTTP contract for directly addressed meta-questions about prior security review status', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'Should not run.',
        findings: [],
      })),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn(),
          listPullRequestFiles: vi.fn(),
          getPullRequestDiff: vi.fn(),
          getRepositoryContent: vi.fn(),
        }),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn(),
          updateCheckRun: vi.fn(),
          listIssueComments: vi.fn(),
          createIssueComment: vi.fn(),
          updateIssueComment: vi.fn(),
          createReviewComment: vi.fn(),
          deleteReviewComment: vi.fn(),
        }),
      },
      reviewEngine,
    });

    try {
      const body = JSON.stringify({
        action: 'created',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        issue: {
          number: 42,
          pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
        },
        comment: {
          body: 'OpenReview, can you explain why the security review already passed?',
        },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m005-s02-ignored-why-004',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        accepted: true,
        status: 'ignored',
      });
      expect(reviewEngine.review).not.toHaveBeenCalled();
    } finally {
      await runtime.close();
    }
  });

  it('returns the ignored HTTP contract for addressed security-review status and meta-question variants', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'Should not run.',
        findings: [],
      })),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn(),
          listPullRequestFiles: vi.fn(),
          getPullRequestDiff: vi.fn(),
          getRepositoryContent: vi.fn(),
        }),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn(),
          updateCheckRun: vi.fn(),
          listIssueComments: vi.fn(),
          createIssueComment: vi.fn(),
          updateIssueComment: vi.fn(),
          createReviewComment: vi.fn(),
          deleteReviewComment: vi.fn(),
        }),
      },
      reviewEngine,
    });

    try {
      for (const [deliveryId, comment] of [
        ['delivery-m005-s02-ignored-security-005', 'OpenReview, security review already passed?'],
        ['delivery-m005-s02-ignored-security-006', 'OpenReview, can you do a security review whether this already passed?'],
      ] as const) {
        const body = JSON.stringify({
          action: 'created',
          installation: { id: 7 },
          repository: { full_name: 'octo-org/openreview-fixtures' },
          issue: {
            number: 42,
            pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
          },
          comment: {
            body: comment,
          },
        });

        const response = await runtime.app.inject({
          method: 'POST',
          url: '/webhooks/github',
          headers: {
            'content-type': 'application/json',
            'x-github-event': 'issue_comment',
            'x-github-delivery': deliveryId,
            'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
          },
          payload: body,
        });

        expect(response.statusCode).toBe(202);
        expect(response.json()).toEqual({
          accepted: true,
          status: 'ignored',
        });
      }

      expect(reviewEngine.review).not.toHaveBeenCalled();
    } finally {
      await runtime.close();
    }
  });

  it('returns the ignored HTTP contract for non-openreview slash commands', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'Should not run.',
        findings: [],
      })),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn(),
          listPullRequestFiles: vi.fn(),
          getPullRequestDiff: vi.fn(),
          getRepositoryContent: vi.fn(),
        }),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn(),
          updateCheckRun: vi.fn(),
          listIssueComments: vi.fn(),
          createIssueComment: vi.fn(),
          updateIssueComment: vi.fn(),
          createReviewComment: vi.fn(),
          deleteReviewComment: vi.fn(),
        }),
      },
      reviewEngine,
    });

    try {
      const body = JSON.stringify({
        action: 'created',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        issue: {
          number: 42,
          pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
        },
        comment: {
          body: '/copilot review',
        },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m005-s02-ignored-003',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        accepted: true,
        status: 'ignored',
      });
      expect(reviewEngine.review).not.toHaveBeenCalled();
    } finally {
      await runtime.close();
    }
  });
});
