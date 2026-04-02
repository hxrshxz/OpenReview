import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { buildServerRuntime } from '../../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('S02 inline-review flow contracts', () => {
  it('shapes review input with repo policy and publishes inline comments while keeping stable summary/check surfaces', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const publisherClient = {
      createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      listIssueComments: vi.fn().mockResolvedValue([]),
      createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      createReviewComment: vi.fn().mockResolvedValue({ id: 'review_comment_1' }),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          title: 'PR 42',
          body: 'Review loop integration fixture.',
          headSha: 'abc123def456',
        }),
        listPullRequestFiles: vi.fn().mockResolvedValue([
          {
            path: '.openreview.yml',
            additions: 8,
            deletions: 0,
          },
          {
            path: 'src/github/webhook-handler.ts',
            additions: 4,
            deletions: 1,
          },
          {
            path: 'docs/readme.md',
            additions: 3,
            deletions: 0,
          },
        ]),
        getPullRequestDiff: vi.fn().mockResolvedValue([
          'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
          '--- a/src/github/webhook-handler.ts',
          '+++ b/src/github/webhook-handler.ts',
          '@@ -24,2 +24,4 @@',
          ' const verified = verify(signature);',
          '+const accepted = verifySignature(signature, rawBody);',
          '+return accepted;',
          ' }',
        ].join('\n')),
        getRepositoryContent: vi.fn().mockResolvedValue([
          'instructions: Focus on auth and webhook edge cases.',
          'paths:',
          '  include:',
          '    - src/github/**',
          '  exclude:',
          '    - docs/**',
          'triggers:',
          '  automatic: true',
          '  commands: true',
          'limits:',
          '  maxFiles: 50',
          '  maxDiffLines: 1200',
        ].join('\n')),
      }),
    };
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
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
      })),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory,
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(publisherClient),
      },
      reviewEngine,
    });

    try {
      const body = JSON.stringify({
        action: 'opened',
        installation: { id: 7 },
        number: 42,
        pull_request: {
          number: 42,
          head: { sha: 'abc123def456' },
        },
        repository: { full_name: 'octo-org/openreview-fixtures' },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-opened-s02-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(reviewEngine.review).toHaveBeenCalledWith(
        expect.objectContaining({
          reviewPolicy: expect.objectContaining({
            instructions: expect.any(String),
            paths: expect.objectContaining({
              include: ['src/github/**'],
            }),
          }),
        }),
      );
      expect(publisherClient.createIssueComment).toHaveBeenCalledTimes(1);
      expect(publisherClient.createCheckRun).toHaveBeenCalledTimes(1);
      expect(publisherClient.createReviewComment).toHaveBeenCalledTimes(1);
      expect(runtime.store.listReviewPublications()).toEqual([
        expect.objectContaining({
          inlineCommentIds: ['review_comment_1'],
        }),
      ]);
    } finally {
      await runtime.close();
    }
  });

  it('routes a PR command rerun through the shared flow and reuses the stable summary/check surfaces', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const publisherClient = {
      createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      listIssueComments: vi.fn().mockResolvedValue([]),
      createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      createReviewComment: vi.fn().mockResolvedValue({ id: 'review_comment_1' }),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          title: 'PR 42',
          body: 'Review loop integration fixture.',
          headSha: 'abc123def456',
        }),
        listPullRequestFiles: vi.fn().mockResolvedValue([
          {
            path: 'src/github/webhook-handler.ts',
            additions: 4,
            deletions: 1,
          },
        ]),
        getPullRequestDiff: vi.fn().mockResolvedValue([
          'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
          '--- a/src/github/webhook-handler.ts',
          '+++ b/src/github/webhook-handler.ts',
          '@@ -24,2 +24,4 @@',
          ' const verified = verify(signature);',
          '+const accepted = verifySignature(signature, rawBody);',
          '+return accepted;',
          ' }',
        ].join('\n')),
        getRepositoryContent: vi.fn().mockResolvedValue([
          'instructions: Focus on auth and webhook edge cases.',
          'paths:',
          '  include:',
          '    - src/github/**',
        ].join('\n')),
      }),
    };
    const reviewEngine: ReviewEngine = {
      review: vi
        .fn()
        .mockResolvedValueOnce({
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
        })
        .mockResolvedValueOnce({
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
        }),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory,
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(publisherClient),
      },
      reviewEngine,
    });

    try {
      const pullRequestBody = JSON.stringify({
        action: 'opened',
        installation: { id: 7 },
        number: 42,
        pull_request: {
          number: 42,
          head: { sha: 'abc123def456' },
        },
        repository: { full_name: 'octo-org/openreview-fixtures' },
      });
      const commandBody = JSON.stringify({
        action: 'created',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        issue: {
          number: 42,
          pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
        },
        comment: {
          body: '/openreview rerun',
        },
      });

      const firstResponse = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-opened-s02-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, pullRequestBody),
        },
        payload: pullRequestBody,
      });
      const secondResponse = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-command-s02-002',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, commandBody),
        },
        payload: commandBody,
      });

      expect(firstResponse.statusCode).toBe(202);
      expect(secondResponse.statusCode).toBe(202);
      expect(runtime.store.listReviewRuns()).toHaveLength(2);
      expect(publisherClient.createCheckRun).toHaveBeenCalledTimes(1);
      expect(publisherClient.updateCheckRun).toHaveBeenCalledTimes(3);
      expect(publisherClient.createIssueComment).toHaveBeenCalledTimes(1);
      expect(publisherClient.updateIssueComment).toHaveBeenCalledTimes(1);
      expect(publisherClient.createReviewComment).toHaveBeenCalledTimes(2);
    } finally {
      await runtime.close();
    }
  });
});
