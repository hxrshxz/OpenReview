import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { buildServerRuntime } from '../../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M002/S01 review lifecycle integration contracts', () => {
  it('reconciles stale inline publication across repeated PR updates and keeps diagnostics inspectable', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const publisherClient = {
      createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      listIssueComments: vi.fn().mockResolvedValue([]),
      createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      createReviewComment: vi.fn().mockResolvedValue({ id: 'inline_1' }),
      deleteReviewComment: vi.fn().mockResolvedValue(undefined),
    };
    let headSha = 'abc123def456';
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockImplementation(() => ({
        getPullRequest: vi.fn().mockImplementation(async () => ({
          title: 'PR 42',
          body: 'lifecycle fixture',
          headSha,
        })),
        listPullRequestFiles: vi.fn().mockResolvedValue([
          { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
        ]),
        getPullRequestDiff: vi.fn().mockResolvedValue('diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts\n@@ -24,2 +24,4 @@\n const verified = verify(signature);\n+const accepted = verifySignature(signature, rawBody);\n+return accepted;\n }\n'),
        getRepositoryContent: vi.fn().mockResolvedValue(null),
      })),
    };
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'Lifecycle fixture review.',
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
      const firstBody = JSON.stringify({
        action: 'opened',
        installation: { id: 7 },
        number: 42,
        pull_request: { number: 42, head: { sha: 'abc123def456' } },
        repository: { full_name: 'octo-org/openreview-fixtures' },
      });
      const secondBody = JSON.stringify({
        action: 'synchronize',
        installation: { id: 7 },
        number: 42,
        pull_request: { number: 42, head: { sha: 'def789ghi000' } },
        repository: { full_name: 'octo-org/openreview-fixtures' },
      });

      const first = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-m002-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, firstBody),
        },
        payload: firstBody,
      });
      headSha = 'def789ghi000';
      const second = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-m002-002',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, secondBody),
        },
        payload: secondBody,
      });

      expect(first.statusCode).toBe(202);
      expect(second.statusCode).toBe(202);
      expect(publisherClient.deleteReviewComment).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.close();
    }
  });
});
