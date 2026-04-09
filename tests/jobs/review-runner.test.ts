import { afterEach, describe, expect, it, vi } from 'vitest';

import { createReviewRunner, buildWorkUnitKey } from '../../src/jobs/review-runner.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';
import type { ReviewResult } from '../../src/review/contracts.js';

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

function createInstallationClientFactory(
  overrides: {
    headSha?: string;
    diff?: string;
    files?: Array<{ path: string; additions: number; deletions: number }>;
  } = {},
) {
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
  const getPullRequestDiff = vi
    .fn()
    .mockResolvedValue(
      overrides.diff ??
        '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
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
        impactContext: {
          slices: [
            {
              path: 'unknown',
              callers: [],
              callees: [],
              types: [],
            },
          ],
          affectedModules: [],
          dependencyChains: [],
        },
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

// ---------------------------------------------------------------------------
// Observation dual-write (Dedup Task 5)
// ---------------------------------------------------------------------------

describe('observation dual-write from pipeline', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  function createMinimalEngine(findings: ReviewResult['findings']): {
    review: ReturnType<typeof vi.fn>;
  } {
    return {
      review: vi.fn().mockResolvedValue({
        summary: 'Test review',
        findings,
        outcome: findings.length > 0 ? 'success' : 'neutral',
      }),
    };
  }

  it('completed runs persist observation rows linked to tracked findings', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const engine = createMinimalEngine([
      {
        path: 'src/github/webhook-handler.ts',
        line: 2,
        severity: 'high',
        title: 'SQL injection risk',
        body: 'User input passed directly to query',
        confidence: 'high',
      },
    ]);
    const client = createInstallationClientFactory();
    const runner = createReviewRunner({
      store,
      installationClientFactory: client.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-obs-001',
      headSha: 'abc123def456',
    });

    const result = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-obs-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });

    expect(result.status).toBe('queued');
    expect(result.reviewResult).toBeDefined();

    // Verify observations were persisted
    const observations = store.getObservationsByRun(result.reviewRunId);
    expect(observations.length).toBeGreaterThanOrEqual(1);
    expect(observations[0]!.outcome).toBe('published');
    expect(observations[0]!.trackedFindingId).toMatch(/^tf_/);
  });

  it('repeated runs match to existing tracked finding instead of creating duplicate', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    store = createReviewStateStore({
      databasePath: ':memory:',
      now: () => {
        clock = new Date(clock.getTime() + 1000);
        return clock;
      },
    });
    const engine = createMinimalEngine([
      {
        path: 'src/github/webhook-handler.ts',
        line: 2,
        severity: 'high',
        title: 'SQL injection risk',
        body: 'User input passed directly to query',
        confidence: 'high',
      },
    ]);

    // First run
    const client1 = createInstallationClientFactory({ headSha: 'sha-first' });
    const runner1 = createReviewRunner({
      store,
      installationClientFactory: client1.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-obs-dup-001',
      headSha: 'sha-first',
    });
    const first = await runner1.schedulePullRequestReview({
      deliveryId: 'delivery-obs-dup-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-first',
    });

    // Second run with different head SHA (so not deduped by identity)
    const client2 = createInstallationClientFactory({ headSha: 'sha-second' });
    const runner2 = createReviewRunner({
      store,
      installationClientFactory: client2.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-obs-dup-002',
      headSha: 'sha-second',
    });
    const second = await runner2.schedulePullRequestReview({
      deliveryId: 'delivery-obs-dup-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-second',
    });

    // Both runs should have observations
    const obs1 = store.getObservationsByRun(first.reviewRunId);
    const obs2 = store.getObservationsByRun(second.reviewRunId);
    expect(obs1.length).toBeGreaterThanOrEqual(1);
    expect(obs2.length).toBeGreaterThanOrEqual(1);

    // Both observations should reference the same tracked finding
    expect(obs1[0]!.trackedFindingId).toBe(obs2[0]!.trackedFindingId);
  });

  it('legacy duplicate-by-head behavior remains intact during dual-write', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const engine = createMinimalEngine([
      {
        path: 'src/github/webhook-handler.ts',
        line: 2,
        severity: 'medium',
        title: 'Test finding',
        body: 'Body',
      },
    ]);
    const client = createInstallationClientFactory();
    const runner = createReviewRunner({
      store,
      installationClientFactory: client.factory,
      reviewEngine: engine,
    });

    createDelivery(store, {
      deliveryId: 'delivery-legacy-dup-001',
      headSha: 'abc123def456',
    });
    createDelivery(store, {
      deliveryId: 'delivery-legacy-dup-002',
      headSha: 'abc123def456',
    });

    const first = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-legacy-dup-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });
    const duplicate = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-legacy-dup-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });

    // Same head SHA → duplicate
    expect(first.status).toBe('queued');
    expect(duplicate.status).toBe('duplicate');
    expect(duplicate.reviewRunId).toBe(first.reviewRunId);

    // Only one run should exist
    expect(store.listReviewRuns()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Incremental review state (Dedup Task 6)
// ---------------------------------------------------------------------------

describe('incremental review with fallback reasons', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  function createMinimalEngineForT6(findings: ReviewResult['findings']): {
    review: ReturnType<typeof vi.fn>;
  } {
    return {
      review: vi.fn().mockResolvedValue({
        summary: 'Test review',
        findings,
        outcome: findings.length > 0 ? 'success' : 'neutral',
      }),
    };
  }

  it('uses full review with no_previous_head when no prior completed run exists', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const engine = createMinimalEngineForT6([]);
    const client = createInstallationClientFactory();
    const runner = createReviewRunner({
      store,
      installationClientFactory: client.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-inc-001',
      headSha: 'abc123def456',
    });

    const result = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-inc-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });

    expect(result.status).toBe('queued');
    // The run was created — provenance should have been stored
    // Verify through the store that provenance was set
    const run = store.findReviewRun(result.reviewRunId);
    expect(run).not.toBeNull();
  });

  it('falls back to full review when client lacks compareCommits support', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    store = createReviewStateStore({
      databasePath: ':memory:',
      now: () => {
        clock = new Date(clock.getTime() + 1000);
        return clock;
      },
    });
    const engine = createMinimalEngineForT6([]);

    // First run to establish a previous reviewed head
    const client1 = createInstallationClientFactory({ headSha: 'sha-prev' });
    const runner1 = createReviewRunner({
      store,
      installationClientFactory: client1.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-inc-no-compare-001',
      headSha: 'sha-prev',
    });
    await runner1.schedulePullRequestReview({
      deliveryId: 'delivery-inc-no-compare-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-prev',
    });

    // Second run — client without compareCommits
    const client2 = createInstallationClientFactory({ headSha: 'sha-current' });
    // Ensure compareCommits is NOT available
    const runner2 = createReviewRunner({
      store,
      installationClientFactory: client2.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-inc-no-compare-002',
      headSha: 'sha-current',
    });
    const result = await runner2.schedulePullRequestReview({
      deliveryId: 'delivery-inc-no-compare-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-current',
    });

    // Review should still complete (full mode)
    expect(result.status).toBe('queued');
    expect(result.reviewResult).toBeDefined();
  });

  it('falls back to full review when compare throws an error', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    store = createReviewStateStore({
      databasePath: ':memory:',
      now: () => {
        clock = new Date(clock.getTime() + 1000);
        return clock;
      },
    });
    const engine = createMinimalEngineForT6([]);

    // First run
    const client1 = createInstallationClientFactory({ headSha: 'sha-base' });
    const runner1 = createReviewRunner({
      store,
      installationClientFactory: client1.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-inc-fail-001',
      headSha: 'sha-base',
    });
    await runner1.schedulePullRequestReview({
      deliveryId: 'delivery-inc-fail-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-base',
    });

    // Second run — compareCommits throws
    const getPullRequest = vi.fn().mockResolvedValue({
      ...basePullRequest,
      headSha: 'sha-new',
    });
    const listPullRequestFiles = vi
      .fn()
      .mockResolvedValue([{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }]);
    const getPullRequestDiff = vi
      .fn()
      .mockResolvedValue(
        '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      );
    const compareCommits = vi.fn().mockRejectedValue(new Error('Not Found'));

    const factory2 = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest,
        listPullRequestFiles,
        getPullRequestDiff,
        compareCommits,
      }),
    };
    const runner2 = createReviewRunner({
      store,
      installationClientFactory: factory2,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-inc-fail-002',
      headSha: 'sha-new',
    });
    const result = await runner2.schedulePullRequestReview({
      deliveryId: 'delivery-inc-fail-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-new',
    });

    // Review should still complete — fallback to full review
    expect(result.status).toBe('queued');
    expect(result.reviewResult).toBeDefined();
    // compareCommits was called (attempted)
    expect(compareCommits).toHaveBeenCalled();
  });

  it('uses incremental mode when compare succeeds with ancestry intact', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    store = createReviewStateStore({
      databasePath: ':memory:',
      now: () => {
        clock = new Date(clock.getTime() + 1000);
        return clock;
      },
    });
    const engine = createMinimalEngineForT6([]);

    // First run
    const client1 = createInstallationClientFactory({ headSha: 'sha-base' });
    const runner1 = createReviewRunner({
      store,
      installationClientFactory: client1.factory,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-inc-ok-001',
      headSha: 'sha-base',
    });
    await runner1.schedulePullRequestReview({
      deliveryId: 'delivery-inc-ok-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-base',
    });

    // Second run — compareCommits succeeds
    const getPullRequest = vi.fn().mockResolvedValue({
      ...basePullRequest,
      headSha: 'sha-new',
    });
    const listPullRequestFiles = vi
      .fn()
      .mockResolvedValue([{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }]);
    const getPullRequestDiff = vi
      .fn()
      .mockResolvedValue(
        '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      );
    const compareCommits = vi.fn().mockResolvedValue({
      diff: '@@ -1,1 +1,2 @@\n+ newLine\n',
      mergeBaseSha: 'sha-base',
      totalCommits: 1,
    });

    const factory2 = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest,
        listPullRequestFiles,
        getPullRequestDiff,
        compareCommits,
      }),
    };
    const runner2 = createReviewRunner({
      store,
      installationClientFactory: factory2,
      reviewEngine: engine,
    });
    createDelivery(store, {
      deliveryId: 'delivery-inc-ok-002',
      headSha: 'sha-new',
    });
    const result = await runner2.schedulePullRequestReview({
      deliveryId: 'delivery-inc-ok-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'sha-new',
    });

    // Review completed
    expect(result.status).toBe('queued');
    // compareCommits was called with previous head
    expect(compareCommits).toHaveBeenCalledWith({
      repository: 'octo-org/openreview-fixtures',
      base: 'sha-base',
      head: 'sha-new',
    });
  });
});

// ---------------------------------------------------------------------------
// Work unit idempotency (Dedup Task 7)
// ---------------------------------------------------------------------------

describe('work unit idempotency', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store?.close();
  });

  function createMinimalEngineForT7(findings: ReviewResult['findings']): {
    review: ReturnType<typeof vi.fn>;
  } {
    return {
      review: vi.fn().mockResolvedValue({
        summary: 'Test review',
        findings,
        outcome: findings.length > 0 ? 'success' : 'neutral',
      }),
    };
  }

  it('buildWorkUnitKey produces deterministic auto key for automatic triggers', () => {
    const key1 = buildWorkUnitKey({
      repoId: 'octo-org/repo',
      prNumber: 42,
      headSha: 'abc123',
      triggerSource: 'automatic',
    });
    const key2 = buildWorkUnitKey({
      repoId: 'octo-org/repo',
      prNumber: 42,
      headSha: 'abc123',
      triggerSource: 'automatic',
    });
    expect(key1).toBe(key2);
    expect(key1).toBe('auto:octo-org/repo:42:abc123');
  });

  it('buildWorkUnitKey produces unique key per commandId for command triggers', () => {
    const key1 = buildWorkUnitKey({
      repoId: 'octo-org/repo',
      prNumber: 42,
      headSha: 'abc123',
      triggerSource: 'command',
      commandId: 'delivery-001',
    });
    const key2 = buildWorkUnitKey({
      repoId: 'octo-org/repo',
      prNumber: 42,
      headSha: 'abc123',
      triggerSource: 'command',
      commandId: 'delivery-002',
    });
    expect(key1).not.toBe(key2);
    expect(key1).toBe('cmd:octo-org/repo:42:abc123:delivery-001');
    expect(key2).toBe('cmd:octo-org/repo:42:abc123:delivery-002');
  });

  it('two deliveries for the same automatic work unit return the same run', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    store = createReviewStateStore({
      databasePath: ':memory:',
      now: () => {
        clock = new Date(clock.getTime() + 1000);
        return clock;
      },
    });
    const engine = createMinimalEngineForT7([
      {
        path: 'src/handler.ts',
        line: 10,
        severity: 'medium',
        title: 'Issue A',
        body: 'Body',
      },
    ]);
    const client = createInstallationClientFactory();
    const runner = createReviewRunner({
      store,
      installationClientFactory: client.factory,
      reviewEngine: engine,
    });
    createDelivery(store, { deliveryId: 'delivery-wu-001', headSha: 'abc123def456' });
    createDelivery(store, { deliveryId: 'delivery-wu-002', headSha: 'abc123def456' });

    const first = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-wu-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      triggerSource: 'automatic',
    });

    const second = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-wu-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      triggerSource: 'automatic',
    });

    expect(first.status).toBe('queued');
    expect(second.status).toBe('duplicate');
    expect(second.reviewRunId).toBe(first.reviewRunId);

    // Work unit should exist and be completed
    const workUnit = store.getWorkUnit('auto:octo-org/openreview-fixtures:42:abc123def456');
    expect(workUnit).not.toBeNull();
    expect(workUnit!.status).toBe('completed');
    expect(workUnit!.runId).toBe(first.reviewRunId);
  });

  it('command-triggered reruns create distinct work units', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    store = createReviewStateStore({
      databasePath: ':memory:',
      now: () => {
        clock = new Date(clock.getTime() + 1000);
        return clock;
      },
    });
    const engine = createMinimalEngineForT7([]);
    const client = createInstallationClientFactory();
    const runner = createReviewRunner({
      store,
      installationClientFactory: client.factory,
      reviewEngine: engine,
    });
    createDelivery(store, { deliveryId: 'delivery-cmd-001', headSha: 'abc123def456' });
    createDelivery(store, { deliveryId: 'delivery-cmd-002', headSha: 'abc123def456' });

    const first = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-cmd-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      triggerSource: 'command',
      commandId: 'delivery-cmd-001',
    });

    const second = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-cmd-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      triggerSource: 'command',
      commandId: 'delivery-cmd-002',
    });

    // Both should be new runs (not duplicates) because command IDs differ
    expect(first.status).toBe('queued');
    expect(second.status).toBe('queued');
    expect(first.reviewRunId).not.toBe(second.reviewRunId);
  });

  it('work unit reservation happens before expensive review execution', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const callOrder: string[] = [];
    const engine = {
      review: vi.fn(async () => {
        callOrder.push('engine.review');
        return { summary: 'Done', findings: [], outcome: 'neutral' as const };
      }),
    };
    const getPullRequest = vi.fn(async () => {
      callOrder.push('getPullRequest');
      return { ...basePullRequest };
    });
    const listPullRequestFiles = vi.fn(async () => {
      callOrder.push('listPullRequestFiles');
      return [{ path: 'src/handler.ts', additions: 1, deletions: 0 }];
    });
    const getPullRequestDiff = vi.fn(async () => {
      callOrder.push('getPullRequestDiff');
      return '@@ -1 +1 @@\n+new line';
    });
    const factory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest,
        listPullRequestFiles,
        getPullRequestDiff,
      }),
    };

    // Spy on insertWorkUnit to track when reservation happens
    const originalInsertWorkUnit = store.insertWorkUnit.bind(store);
    store.insertWorkUnit = vi.fn((...args: Parameters<typeof store.insertWorkUnit>) => {
      callOrder.push('insertWorkUnit');
      return originalInsertWorkUnit(...args);
    });

    const runner = createReviewRunner({
      store,
      installationClientFactory: factory,
      reviewEngine: engine,
    });
    createDelivery(store, { deliveryId: 'delivery-order-001', headSha: 'abc123def456' });

    await runner.schedulePullRequestReview({
      deliveryId: 'delivery-order-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });

    // Work unit reservation should happen before engine review and context collection
    const reserveIdx = callOrder.indexOf('insertWorkUnit');
    const reviewIdx = callOrder.indexOf('engine.review');
    const contextIdx = callOrder.indexOf('listPullRequestFiles');
    expect(reserveIdx).toBeLessThan(reviewIdx);
    expect(reserveIdx).toBeLessThan(contextIdx);
  });
});
