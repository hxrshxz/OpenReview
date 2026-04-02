import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitHubPublisher } from '../../src/github/publisher.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';

function seedRun(store: ReviewStateStore, input: { runId: string; deliveryId: string; headSha: string }) {
  store.createWebhookDelivery({
    deliveryId: input.deliveryId,
    eventName: 'pull_request',
    action: 'opened',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: input.headSha,
    installationId: 7,
  });

  return store.createReviewRun({
    id: input.runId,
    deliveryId: input.deliveryId,
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: input.headSha,
    installationId: 7,
    phase: 'reviewed',
    status: 'completed',
  });
}

describe('review publication lifecycle contracts', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('supersedes stale inline publication when a new head SHA is reviewed instead of accumulating orphaned inline comments', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = {
      createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      listIssueComments: vi.fn().mockResolvedValue([]),
      createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      createReviewComment: vi.fn().mockResolvedValue({ id: 'inline_1' }),
      deleteReviewComment: vi.fn().mockResolvedValue(undefined),
    };
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const firstRun = seedRun(store, { runId: 'run_1', deliveryId: 'delivery_1', headSha: 'abc123def456' });
    store.updateReviewRunContext(firstRun.id, {
      phase: 'queued',
      status: 'queued',
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
        title: 'PR 42',
        body: 'first run',
        diff: 'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts\n@@ -24,2 +24,4 @@\n const verified = verify(signature);\n+const accepted = verifySignature(signature, rawBody);\n+return accepted;\n }\n',
      },
    });
    store.updateReviewRunResult(firstRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'First run',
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
    });
    await publisher.publishReviewRun(firstRun.id);

    const secondRun = seedRun(store, { runId: 'run_2', deliveryId: 'delivery_2', headSha: 'def789ghi000' });
    store.updateReviewRunContext(secondRun.id, {
      phase: 'queued',
      status: 'queued',
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'def789ghi000',
        title: 'PR 42',
        body: 'second run',
        diff: 'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts\n@@ -24,2 +24,4 @@\n const verified = verify(signature);\n+const accepted = verifySignature(signature, rawBody);\n+return accepted;\n }\n',
      },
    });
    store.updateReviewRunResult(secondRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Second run',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 25,
            severity: 'high',
            title: 'Signature validation can still be bypassed',
            body: 'The raw body must still be part of the signature verification input.',
          },
        ],
      },
    });

    await expect(publisher.publishReviewRun(secondRun.id)).resolves.toEqual(
      expect.objectContaining({
        reviewRunId: 'run_2',
      }),
    );
    expect(client.deleteReviewComment).toHaveBeenCalledTimes(1);
  });
});
