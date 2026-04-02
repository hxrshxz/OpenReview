import { afterEach, describe, expect, it, vi } from 'vitest';

import { createReviewRunner } from '../../src/jobs/review-runner.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';

const basePullRequest = {
  title: 'Tighten webhook signature verification',
  body: 'Adds stricter signature checks before scheduling reviews.',
  headSha: 'abc123def456',
};

function createDelivery(
  store: ReviewStateStore,
  input: {
    deliveryId: string;
    headSha: string;
  },
) {
  store.createWebhookDelivery({
    deliveryId: input.deliveryId,
    eventName: 'pull_request',
    action: 'opened',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: input.headSha,
    installationId: 7,
  });
}

function createInstallationClientFactory(overrides: {
  headSha?: string;
  diff?: string;
  files?: Array<{ path: string; additions: number; deletions: number }>;
} = {}) {
  const getPullRequest = vi.fn().mockResolvedValue({
    ...basePullRequest,
    ...(overrides.headSha ? { headSha: overrides.headSha } : {}),
  });
  const listPullRequestFiles = vi.fn().mockResolvedValue(
    overrides.files ?? [
      {
        path: 'src/github/webhook-handler.ts',
        additions: 4,
        deletions: 1,
      },
    ],
  );
  const getPullRequestDiff = vi.fn().mockResolvedValue(
    overrides.diff
      ?? '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
  );

  return {
    factory: {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest,
        listPullRequestFiles,
        getPullRequestDiff,
      }),
    },
    getPullRequest,
    listPullRequestFiles,
    getPullRequestDiff,
  };
}

describe('review runner orchestration contracts', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('builds a canonical ReviewRequest from GitHub PR data and persists a queued run', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createInstallationClientFactory();
    const runner = createReviewRunner({
      store,
      installationClientFactory: client.factory,
    });
    createDelivery(store, {
      deliveryId: 'delivery-opened-001',
      headSha: 'abc123def456',
    });

    const result = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-opened-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });

    expect(result).toEqual({
      status: 'queued',
      reviewRunId: expect.any(String),
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
        title: 'Tighten webhook signature verification',
        body: 'Adds stricter signature checks before scheduling reviews.',
        diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
        files: [
          {
            path: 'src/github/webhook-handler.ts',
            additions: 4,
            deletions: 1,
          },
        ],
      },
    });

    expect(client.factory.createInstallationClient).toHaveBeenCalledWith(7);
    expect(store.listReviewRuns()).toEqual([
      expect.objectContaining({
        id: result.reviewRunId,
        deliveryId: 'delivery-opened-001',
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
        phase: 'queued',
        status: 'queued',
        reviewRequest: result.reviewRequest,
      }),
    ]);
  });

  it('dedupes the same repo/pr/headSha identity but creates a new run when the head SHA changes', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const firstClient = createInstallationClientFactory();
    const secondClient = createInstallationClientFactory({ headSha: 'def789ghi000' });
    const installationClientFactory = {
      createInstallationClient: vi
        .fn()
        .mockReturnValueOnce({
          getPullRequest: firstClient.getPullRequest,
          listPullRequestFiles: firstClient.listPullRequestFiles,
          getPullRequestDiff: firstClient.getPullRequestDiff,
        })
        .mockReturnValueOnce({
          getPullRequest: firstClient.getPullRequest,
          listPullRequestFiles: firstClient.listPullRequestFiles,
          getPullRequestDiff: firstClient.getPullRequestDiff,
        })
        .mockReturnValueOnce({
          getPullRequest: secondClient.getPullRequest,
          listPullRequestFiles: secondClient.listPullRequestFiles,
          getPullRequestDiff: secondClient.getPullRequestDiff,
        }),
    };
    const runner = createReviewRunner({
      store,
      installationClientFactory,
    });
    createDelivery(store, {
      deliveryId: 'delivery-opened-001',
      headSha: 'abc123def456',
    });
    createDelivery(store, {
      deliveryId: 'delivery-opened-002',
      headSha: 'abc123def456',
    });
    createDelivery(store, {
      deliveryId: 'delivery-opened-003',
      headSha: 'def789ghi000',
    });

    const first = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-opened-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });
    const duplicate = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-opened-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });
    const rerun = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-opened-003',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'def789ghi000',
    });

    expect(duplicate).toEqual({
      status: 'duplicate',
      reviewRunId: first.reviewRunId,
      reviewRequest: first.reviewRequest,
    });
    expect(rerun).toEqual({
      status: 'queued',
      reviewRunId: expect.any(String),
      reviewRequest: expect.objectContaining({
        headSha: 'def789ghi000',
      }),
    });
    expect(rerun.reviewRunId).not.toBe(first.reviewRunId);
    expect(store.listReviewRuns()).toHaveLength(2);
  });

  it('fails the run with a stable error code when the PR head SHA has already moved on', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createInstallationClientFactory({ headSha: 'def789ghi000' });
    const runner = createReviewRunner({
      store,
      installationClientFactory: client.factory,
    });
    createDelivery(store, {
      deliveryId: 'delivery-opened-001',
      headSha: 'abc123def456',
    });

    await expect(
      runner.schedulePullRequestReview({
        deliveryId: 'delivery-opened-001',
        installationId: 7,
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'abc123def456',
      }),
    ).rejects.toMatchObject({
      code: 'STALE_HEAD_SHA',
    });

    expect(store.listReviewRuns()).toEqual([
      expect.objectContaining({
        deliveryId: 'delivery-opened-001',
        headSha: 'abc123def456',
        phase: 'failed',
        status: 'failed',
        lastErrorCode: 'STALE_HEAD_SHA',
      }),
    ]);
  });
});
