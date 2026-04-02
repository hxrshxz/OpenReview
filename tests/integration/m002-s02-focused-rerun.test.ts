import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { buildServerRuntime } from '../../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M002/S02 focused rerun contracts', () => {
  it('routes a focused review command through the shared flow and makes the effective scope visible in the resulting review request', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'Focused rerun fixture.',
        findings: [],
      })),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'focused rerun fixture',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([
            { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
            { path: 'src/review/prompt.ts', additions: 5, deletions: 1 },
          ]),
          getPullRequestDiff: vi.fn().mockResolvedValue('diff --git a/src/review/prompt.ts b/src/review/prompt.ts\n@@ -1 +1 @@\n-a\n+b\n'),
          getRepositoryContent: vi.fn().mockResolvedValue([
            'instructions: Focus on auth.',
            'paths:',
            '  include:',
            '    - src/github/**',
          ].join('\n')),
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
          body: '/openreview review path src/review/**',
        },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-m002-s02-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(reviewEngine.review).toHaveBeenCalledWith(
        expect.objectContaining({
          reviewPolicy: expect.objectContaining({
            paths: expect.objectContaining({
              include: ['src/review/**'],
            }),
          }),
        }),
      );
    } finally {
      await runtime.close();
    }
  });
});
