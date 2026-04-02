import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { buildServerRuntime } from '../../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M002/S03 repeated-flow trust contracts', () => {
  it('keeps repeated success, partial, and failure runs on one PR lifecycle distinguishable and inspectable', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    let reviewCount = 0;
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => {
        reviewCount += 1;

        if (reviewCount === 1) {
          return {
            outcome: 'success',
            summary: 'Successful review.',
            findings: [],
          };
        }

        if (reviewCount === 2) {
          return {
            outcome: 'neutral',
            summary: 'OpenReview completed with degraded provider output.',
            findings: [],
            diagnostics: {
              errorCode: 'PROVIDER_RESPONSE_INVALID',
              message: 'Provider returned malformed review output',
            },
          };
        }

        return {
          outcome: 'failure',
          summary: 'OpenReview could not complete the review.',
          findings: [],
          diagnostics: {
            errorCode: 'PROVIDER_REQUEST_FAILED',
            message: 'Provider request failed',
          },
        };
      }),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'repeated trust fixture',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([
            { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
          ]),
          getPullRequestDiff: vi.fn().mockResolvedValue('diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts\n@@ -24,2 +24,4 @@\n const verified = verify(signature);\n+const accepted = verifySignature(signature, rawBody);\n+return accepted;\n }\n'),
          getRepositoryContent: vi.fn().mockResolvedValue(null),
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
      const automaticBody = JSON.stringify({
        action: 'synchronize',
        installation: { id: 7 },
        number: 42,
        pull_request: { number: 42, head: { sha: 'abc123def456' } },
        repository: { full_name: 'octo-org/openreview-fixtures' },
      });
      const rerunBody = JSON.stringify({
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

      const first = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-trust-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, automaticBody),
        },
        payload: automaticBody,
      });
      const second = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-trust-002',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, rerunBody),
        },
        payload: rerunBody,
      });
      const third = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issue_comment',
          'x-github-delivery': 'delivery-trust-003',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, rerunBody),
        },
        payload: rerunBody,
      });

      expect(first.statusCode).toBe(202);
      expect(second.statusCode).toBe(202);
      expect(third.statusCode).toBe(202);
      expect(runtime.store.listReviewRuns()).toHaveLength(3);
      expect(runtime.store.listReviewRuns().map((run) => run.reviewResult?.outcome)).toEqual(['success', 'neutral', 'failure']);
      expect(runtime.store.listReviewRuns().map((run) => run.reviewResult?.diagnostics?.errorCode ?? null)).toEqual([null, 'PROVIDER_RESPONSE_INVALID', 'PROVIDER_REQUEST_FAILED']);
    } finally {
      await runtime.close();
    }
  });
});
