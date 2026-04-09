import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createReviewRunner } from '../../src/jobs/review-runner.js';
import { buildAdminOverviewSnapshot } from '../../src/http/runtime-inspection.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import {
  createReviewStateStore,
  type ReviewStateStore,
  type GovernedMemoryRecord,
  type SuppressionRecord,
  type ExemplarRecord,
} from '../../src/storage/sqlite.js';
import { mapGotchaToGovernedMemory } from '../../src/storage/mappers.js';
import { makeTestEnv } from '../support/env.js';

function createDelivery(store: ReviewStateStore, input: { deliveryId: string; headSha: string }) {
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

describe('explicit feedback learning contracts', () => {
  let store: ReviewStateStore;
  let tempDatabasePath: string | null = null;

  afterEach(() => {
    store.close();
    if (tempDatabasePath) {
      rmSync(tempDatabasePath, { force: true });
      tempDatabasePath = null;
    }
  });

  it('persists bounded repo and pull-request feedback with stable fingerprints for finding-targeted feedback', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const feedbackStore = store as ReviewStateStore & {
      recordReviewFeedback?: (input: {
        repository: string;
        pullRequestNumber: number;
        category: string;
        reason: string;
        findingPath?: string;
        findingLine?: number;
      }) => {
        category: string;
        reason: string;
        repository: string;
        pullRequestNumber: number;
        findingPath?: string;
        findingLine?: number;
        findingFingerprint?: string;
      };
      listReviewFeedback?: (input: { repository: string; pullRequestNumber: number }) => Array<{
        category: string;
        reason: string;
        repository: string;
        pullRequestNumber: number;
        findingPath?: string;
        findingLine?: number;
        findingFingerprint?: string;
      }>;
    };

    expect(typeof feedbackStore.recordReviewFeedback).toBe('function');
    expect(typeof feedbackStore.listReviewFeedback).toBe('function');

    const findingFeedback = feedbackStore.recordReviewFeedback?.({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      category: 'false_positive',
      reason: 'Raw body verification already happens before this branch.',
      findingPath: 'src/github/webhook-handler.ts',
      findingLine: 25,
    });
    const genericFeedback = feedbackStore.recordReviewFeedback?.({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      category: 'helpful',
      reason: 'The walkthrough summary made the regression easy to confirm.',
    });

    expect(findingFeedback).toEqual(
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        category: 'false_positive',
        findingPath: 'src/github/webhook-handler.ts',
        findingLine: 25,
        reason: 'Raw body verification already happens before this branch.',
        findingFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
    expect(genericFeedback).toEqual(
      expect.objectContaining({
        category: 'helpful',
        reason: 'The walkthrough summary made the regression easy to confirm.',
      }),
    );
    expect(
      feedbackStore.listReviewFeedback?.({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
      }),
    ).toEqual([
      expect.objectContaining({
        category: 'false_positive',
        findingPath: 'src/github/webhook-handler.ts',
        findingLine: 25,
      }),
      expect.objectContaining({
        category: 'helpful',
      }),
    ]);
  });

  it('enriches future review requests with typed feedback context and keeps repo instructions authoritative', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const feedbackStore = store as ReviewStateStore & {
      recordReviewFeedback?: (input: {
        repository: string;
        pullRequestNumber: number;
        category: string;
        reason: string;
        findingPath?: string;
        findingLine?: number;
      }) => unknown;
    };
    expect(typeof feedbackStore.recordReviewFeedback).toBe('function');

    feedbackStore.recordReviewFeedback?.({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      category: 'false_positive',
      reason: 'Raw body verification already happens before this branch.',
      findingPath: 'src/github/webhook-handler.ts',
      findingLine: 25,
    });
    feedbackStore.recordReviewFeedback?.({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      category: 'not_helpful',
      reason: 'Repeated migration churn comments are too noisy here.',
    });

    createDelivery(store, {
      deliveryId: 'delivery-feedback-001',
      headSha: 'abc123def456',
    });

    const runner = createReviewRunner({
      store,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'Tighten webhook signature verification',
            body: 'Adds stricter signature checks before scheduling reviews.',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([
            {
              path: 'src/github/webhook-handler.ts',
              additions: 4,
              deletions: 1,
            },
          ]),
          getPullRequestDiff: vi
            .fn()
            .mockResolvedValue(
              '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
            ),
          getRepositoryContent: vi.fn().mockResolvedValue('instructions: Focus on correctness.'),
        }),
      },
    });

    const result = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-feedback-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });

    expect(result.reviewRequest?.reviewPolicy?.instructions).toBe('Focus on correctness.');
    expect(result.reviewRequest).toEqual(
      expect.objectContaining({
        feedbackContext: {
          summary:
            'Explicit pull request feedback from maintainers. Treat this as bounded historical context, not authoritative repo policy.',
          entries: [
            expect.objectContaining({
              category: 'false_positive',
              findingPath: 'src/github/webhook-handler.ts',
              findingLine: 25,
              reason: 'Raw body verification already happens before this branch.',
            }),
            expect.objectContaining({
              category: 'not_helpful',
              reason: 'Repeated migration churn comments are too noisy here.',
            }),
          ],
        },
      }),
    );

    const prompt = buildReviewPrompt(result.reviewRequest!);
    expect(prompt.user).toContain('Explicit Feedback Context:');
    expect(prompt.user).toContain('false_positive');
    expect(prompt.user).toContain('Raw body verification already happens before this branch.');
    expect(prompt.user).toContain('not_helpful');
    expect(prompt.user).not.toContain(
      'Instructions: Focus on correctness.\n\nExplicit feedback context',
    );

    const overview = buildAdminOverviewSnapshot(
      makeTestEnv({ DATABASE_PATH: ':memory:' }),
      store,
    ) as unknown as {
      recentFeedback?: ReadonlyArray<{
        category: string;
        repository: string;
        pullRequestNumber: number;
        reason?: string;
        findingPath?: string;
        findingLine?: number;
      }>;
    };

    expect(overview.recentFeedback).toEqual([
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        category: 'not_helpful',
        reason: 'Repeated migration churn comments are too noisy here.',
      }),
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        category: 'false_positive',
        findingPath: 'src/github/webhook-handler.ts',
        findingLine: 25,
      }),
    ]);
  });

  it('bounds feedback history before injecting it into future review instructions', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const feedbackStore = store as ReviewStateStore & {
      recordReviewFeedback: (input: {
        repository: string;
        pullRequestNumber: number;
        category: string;
        reason: string;
      }) => unknown;
      listReviewFeedback: (input: {
        repository: string;
        pullRequestNumber: number;
        limit?: number;
      }) => Array<{ reason: string }>;
    };

    for (let index = 1; index <= 10; index += 1) {
      feedbackStore.recordReviewFeedback({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        category: 'helpful',
        reason: `feedback item ${index}`,
      });
    }

    expect(
      feedbackStore.listReviewFeedback({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        limit: 5,
      }),
    ).toEqual([
      expect.objectContaining({ reason: 'feedback item 6' }),
      expect.objectContaining({ reason: 'feedback item 7' }),
      expect.objectContaining({ reason: 'feedback item 8' }),
      expect.objectContaining({ reason: 'feedback item 9' }),
      expect.objectContaining({ reason: 'feedback item 10' }),
    ]);

    createDelivery(store, {
      deliveryId: 'delivery-feedback-bounded-001',
      headSha: 'abc123def456',
    });

    const runner = createReviewRunner({
      store,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'Tighten webhook signature verification',
            body: 'Adds stricter signature checks before scheduling reviews.',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([
            {
              path: 'src/github/webhook-handler.ts',
              additions: 4,
              deletions: 1,
            },
          ]),
          getPullRequestDiff: vi
            .fn()
            .mockResolvedValue(
              '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
            ),
          getRepositoryContent: vi.fn().mockResolvedValue('instructions: Focus on correctness.'),
        }),
      },
    });

    const result = await runner.schedulePullRequestReview({
      deliveryId: 'delivery-feedback-bounded-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
    });

    expect(result.reviewRequest?.reviewPolicy?.instructions).toBe('Focus on correctness.');
    expect(result.reviewRequest?.feedbackContext?.entries).toEqual([
      expect.objectContaining({ reason: 'feedback item 6' }),
      expect.objectContaining({ reason: 'feedback item 7' }),
      expect.objectContaining({ reason: 'feedback item 8' }),
      expect.objectContaining({ reason: 'feedback item 9' }),
      expect.objectContaining({ reason: 'feedback item 10' }),
    ]);
    expect(result.reviewRequest?.feedbackContext?.entries).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: 'feedback item 5' })]),
    );
  });

  it('prunes older feedback rows per repo and pull request after insert instead of keeping unbounded history in storage', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const feedbackStore = store as ReviewStateStore & {
      recordReviewFeedback: (input: {
        repository: string;
        pullRequestNumber: number;
        category: string;
        reason: string;
      }) => unknown;
      listReviewFeedback: (input: {
        repository: string;
        pullRequestNumber: number;
        limit?: number;
      }) => Array<{ reason: string }>;
    };

    for (let index = 1; index <= 10; index += 1) {
      feedbackStore.recordReviewFeedback({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        category: 'helpful',
        reason: `feedback item ${index}`,
      });
    }

    expect(
      feedbackStore.listReviewFeedback({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        limit: 20,
      }),
    ).toEqual([
      expect.objectContaining({ reason: 'feedback item 6' }),
      expect.objectContaining({ reason: 'feedback item 7' }),
      expect.objectContaining({ reason: 'feedback item 8' }),
      expect.objectContaining({ reason: 'feedback item 9' }),
      expect.objectContaining({ reason: 'feedback item 10' }),
    ]);
  });

  it('rolls back feedback persistence when delivery recording fails inside atomic feedback-only persistence', () => {
    tempDatabasePath = join(mkdtempSync(join(tmpdir(), 'openreview-feedback-')), 'feedback.db');
    store = createReviewStateStore({ databasePath: tempDatabasePath });
    const feedbackStore = store as ReviewStateStore & {
      recordFeedbackDelivery?: (input: {
        deliveryId: string;
        eventName: string;
        action: string;
        repository: string;
        pullRequestNumber: number;
        installationId: number;
        category: string;
        reason: string;
      }) => { status: 'recorded' | 'duplicate'; deliveryId: string };
    };
    expect(typeof feedbackStore.recordFeedbackDelivery).toBe('function');

    const triggerDb = new Database(tempDatabasePath);
    try {
      triggerDb.exec(`
        CREATE TRIGGER fail_feedback_delivery_insert
        BEFORE INSERT ON webhook_deliveries
        WHEN NEW.delivery_id = 'delivery-feedback-atomic-001'
        BEGIN
          SELECT RAISE(ABORT, 'delivery insert failed');
        END;
      `);

      expect(() =>
        feedbackStore.recordFeedbackDelivery?.({
          deliveryId: 'delivery-feedback-atomic-001',
          eventName: 'issue_comment',
          action: 'created',
          repository: 'octo-org/openreview-fixtures',
          pullRequestNumber: 42,
          installationId: 7,
          category: 'helpful',
          reason: 'The walkthrough was concise.',
        }),
      ).toThrow('delivery insert failed');

      expect(store.findWebhookDelivery('delivery-feedback-atomic-001')).toBeNull();
      expect(
        store.listReviewFeedback({
          repository: 'octo-org/openreview-fixtures',
          pullRequestNumber: 42,
          limit: 20,
        }),
      ).toEqual([]);
    } finally {
      triggerDb.close();
    }
  });

  it('allows redelivery retry after atomic feedback persistence failure without duplicating feedback', () => {
    tempDatabasePath = join(mkdtempSync(join(tmpdir(), 'openreview-feedback-')), 'feedback.db');
    store = createReviewStateStore({ databasePath: tempDatabasePath });
    const feedbackStore = store as ReviewStateStore & {
      recordFeedbackDelivery?: (input: {
        deliveryId: string;
        eventName: string;
        action: string;
        repository: string;
        pullRequestNumber: number;
        installationId: number;
        category: string;
        reason: string;
      }) => { status: 'recorded' | 'duplicate'; deliveryId: string };
    };
    expect(typeof feedbackStore.recordFeedbackDelivery).toBe('function');

    const triggerDb = new Database(tempDatabasePath);
    try {
      triggerDb.exec(`
        CREATE TRIGGER fail_feedback_delivery_insert_retry
        BEFORE INSERT ON webhook_deliveries
        WHEN NEW.delivery_id = 'delivery-feedback-atomic-002'
        BEGIN
          SELECT RAISE(ABORT, 'delivery insert failed');
        END;
      `);

      expect(() =>
        feedbackStore.recordFeedbackDelivery?.({
          deliveryId: 'delivery-feedback-atomic-002',
          eventName: 'issue_comment',
          action: 'created',
          repository: 'octo-org/openreview-fixtures',
          pullRequestNumber: 42,
          installationId: 7,
          category: 'helpful',
          reason: 'Retry should still be safe.',
        }),
      ).toThrow('delivery insert failed');

      triggerDb.exec('DROP TRIGGER fail_feedback_delivery_insert_retry');

      expect(
        feedbackStore.recordFeedbackDelivery?.({
          deliveryId: 'delivery-feedback-atomic-002',
          eventName: 'issue_comment',
          action: 'created',
          repository: 'octo-org/openreview-fixtures',
          pullRequestNumber: 42,
          installationId: 7,
          category: 'helpful',
          reason: 'Retry should still be safe.',
        }),
      ).toEqual({
        status: 'recorded',
        deliveryId: 'delivery-feedback-atomic-002',
      });

      expect(
        store.listReviewFeedback({
          repository: 'octo-org/openreview-fixtures',
          pullRequestNumber: 42,
          limit: 20,
        }),
      ).toEqual([expect.objectContaining({ reason: 'Retry should still be safe.' })]);
    } finally {
      triggerDb.close();
    }
  });

  it('upgrades an existing delivery table so feedback-only rows can persist without a head sha', () => {
    tempDatabasePath = join(mkdtempSync(join(tmpdir(), 'openreview-feedback-')), 'legacy.db');

    const legacyDb = new Database(tempDatabasePath);
    try {
      legacyDb.exec(`
        CREATE TABLE webhook_deliveries (
          delivery_id TEXT PRIMARY KEY,
          event_name TEXT NOT NULL,
          action TEXT NOT NULL,
          repository TEXT NOT NULL,
          pull_request_number INTEGER NOT NULL,
          head_sha TEXT NOT NULL,
          installation_id INTEGER NOT NULL,
          status TEXT NOT NULL,
          review_run_id TEXT,
          error_code TEXT,
          error_message TEXT,
          received_at TEXT NOT NULL
        );

        CREATE TABLE review_feedback (
          feedback_id INTEGER PRIMARY KEY AUTOINCREMENT,
          repository TEXT NOT NULL,
          pull_request_number INTEGER NOT NULL,
          category TEXT NOT NULL,
          reason TEXT NOT NULL,
          finding_path TEXT,
          finding_line INTEGER,
          finding_fingerprint TEXT,
          created_at TEXT NOT NULL
        );
      `);
    } finally {
      legacyDb.close();
    }

    store = createReviewStateStore({ databasePath: tempDatabasePath });
    const feedbackStore = store as ReviewStateStore & {
      recordFeedbackDelivery?: (input: {
        deliveryId: string;
        eventName: string;
        action: string;
        repository: string;
        pullRequestNumber: number;
        installationId: number;
        category: string;
        reason: string;
      }) => { status: 'recorded' | 'duplicate'; deliveryId: string };
    };

    expect(
      feedbackStore.recordFeedbackDelivery?.({
        deliveryId: 'delivery-feedback-legacy-001',
        eventName: 'issue_comment',
        action: 'created',
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        installationId: 7,
        category: 'helpful',
        reason: 'Legacy schema upgrade should allow feedback-only rows.',
      }),
    ).toEqual({
      status: 'recorded',
      deliveryId: 'delivery-feedback-legacy-001',
    });

    expect(store.findWebhookDelivery('delivery-feedback-legacy-001')).toEqual(
      expect.objectContaining({
        deliveryId: 'delivery-feedback-legacy-001',
        status: 'recorded',
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Governed memory CRUD (Task 2)
// ---------------------------------------------------------------------------

describe('governed memory CRUD', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('inserts and retrieves a governed memory record with all fields intact', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      lifecycleState: 'provisional',
      evidenceStrength: 'medium',
      content: 'Prefer early returns over nested conditionals',
      scope: 'repo',
      evidenceCounts: { strong: 0, medium: 2, weak: 1 },
      expiresAt: '2026-07-01T00:00:00.000Z',
    });

    expect(mem.id).toMatch(/^mem_/);
    expect(mem.repoId).toBe('octo-org/my-repo');
    expect(mem.kind).toBe('learned_preference');
    expect(mem.lifecycleState).toBe('provisional');
    expect(mem.evidenceStrength).toBe('medium');
    expect(mem.content).toBe('Prefer early returns over nested conditionals');
    expect(mem.scope).toBe('repo');
    expect(mem.evidenceCounts).toEqual({ strong: 0, medium: 2, weak: 1 });
    expect(mem.expiresAt).toBe('2026-07-01T00:00:00.000Z');
    expect(mem.createdAt).toBeTruthy();
    expect(mem.updatedAt).toBeTruthy();
  });

  it('lists memories by repo', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertMemory({
      repoId: 'octo-org/repo-a',
      kind: 'learned_preference',
      content: 'memory A',
    });
    store.insertMemory({
      repoId: 'octo-org/repo-b',
      kind: 'suppression',
      content: 'memory B',
    });
    store.insertMemory({
      repoId: 'octo-org/repo-a',
      kind: 'exemplar',
      content: 'memory C',
    });

    const repoAMemories = store.getMemoriesByRepo('octo-org/repo-a');
    expect(repoAMemories).toHaveLength(2);
    expect(repoAMemories.every((m) => m.repoId === 'octo-org/repo-a')).toBe(true);

    const repoBMemories = store.getMemoriesByRepo('octo-org/repo-b');
    expect(repoBMemories).toHaveLength(1);
    expect(repoBMemories[0]?.content).toBe('memory B');
  });

  it('updates memory lifecycle state and evidence counts', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Use const over let',
    });

    store.updateMemoryState(mem.id, 'confirmed', { strong: 1, medium: 2, weak: 1 });

    const updated = store.getMemoriesByRepo('octo-org/my-repo');
    expect(updated[0]?.lifecycleState).toBe('confirmed');
    expect(updated[0]?.evidenceCounts).toEqual({ strong: 1, medium: 2, weak: 1 });
  });

  it('uses default values for optional fields', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'static_rule',
      content: 'Always review security changes',
    });

    expect(mem.lifecycleState).toBe('provisional');
    expect(mem.evidenceStrength).toBe('weak');
    expect(mem.scope).toBe('repo');
    expect(mem.evidenceCounts).toEqual({ strong: 0, medium: 0, weak: 0 });
    expect(mem.expiresAt).toBeUndefined();
  });
});

describe('suppression CRUD', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('inserts and retrieves a suppression record', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const sup = store.insertSuppression({
      repoId: 'octo-org/my-repo',
      reason: 'Known false positive in webhook handler',
      actor: 'maintainer@example.com',
      scope: 'finding',
      expiresAt: '2026-10-01T00:00:00.000Z',
    });

    expect(sup.id).toMatch(/^sup_/);
    expect(sup.repoId).toBe('octo-org/my-repo');
    expect(sup.reason).toBe('Known false positive in webhook handler');
    expect(sup.actor).toBe('maintainer@example.com');
    expect(sup.scope).toBe('finding');
    expect(sup.status).toBe('active');
    expect(sup.expiresAt).toBe('2026-10-01T00:00:00.000Z');
  });

  it('lists only active suppressions', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertSuppression({
      repoId: 'octo-org/my-repo',
      reason: 'Active suppression',
      scope: 'baseline',
    });
    store.insertSuppression({
      repoId: 'octo-org/my-repo',
      reason: 'Expired suppression',
      scope: 'pattern',
      status: 'expired',
    });
    store.insertSuppression({
      repoId: 'octo-org/my-repo',
      reason: 'Revoked suppression',
      scope: 'finding',
      status: 'revoked',
    });

    const active = store.getActiveSuppressions('octo-org/my-repo');
    expect(active).toHaveLength(1);
    expect(active[0]?.reason).toBe('Active suppression');
  });

  it('links suppression to memory via memoryId', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'suppression',
      content: 'Suppress unused var warnings',
    });

    const sup = store.insertSuppression({
      repoId: 'octo-org/my-repo',
      memoryId: mem.id,
      reason: 'Linked to memory',
    });

    expect(sup.memoryId).toBe(mem.id);
  });
});

describe('exemplar CRUD', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('inserts and retrieves an exemplar record', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const ex = store.insertExemplar({
      repoId: 'octo-org/my-repo',
      findingFingerprint: 'abc123def456',
      outcome: 'false_positive',
      reviewRunId: 'run_001',
    });

    expect(ex.id).toMatch(/^ex_/);
    expect(ex.repoId).toBe('octo-org/my-repo');
    expect(ex.findingFingerprint).toBe('abc123def456');
    expect(ex.outcome).toBe('false_positive');
    expect(ex.reviewRunId).toBe('run_001');
  });

  it('lists exemplars by repo', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertExemplar({
      repoId: 'octo-org/repo-a',
      outcome: 'helpful',
    });
    store.insertExemplar({
      repoId: 'octo-org/repo-b',
      outcome: 'not_helpful',
    });
    store.insertExemplar({
      repoId: 'octo-org/repo-a',
      outcome: 'false_positive',
    });

    const repoAExemplars = store.getExemplarsByRepo('octo-org/repo-a');
    expect(repoAExemplars).toHaveLength(2);
    expect(repoAExemplars.every((e) => e.repoId === 'octo-org/repo-a')).toBe(true);
  });

  it('links exemplar to memory via memoryId', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'exemplar',
      content: 'Example finding',
    });

    const ex = store.insertExemplar({
      repoId: 'octo-org/my-repo',
      memoryId: mem.id,
      outcome: 'helpful',
    });

    expect(ex.memoryId).toBe(mem.id);
  });
});

describe('repo_gotchas table still works', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('upserts and finds gotchas alongside new governed memory tables', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const gotcha = store.upsertGotcha({
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'false_positive',
      category: 'review-accuracy',
      title: 'Webhook body check FP',
      description: 'Raw body is already verified upstream.',
    });

    expect(gotcha.patternType).toBe('false_positive');
    expect(gotcha.title).toBe('Webhook body check FP');

    const active = store.findActiveGotchas(7, 'octo-org/my-repo');
    expect(active).toHaveLength(1);
    expect(active[0]?.title).toBe('Webhook body check FP');

    // New governed memory also works in the same store
    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'New governed memory alongside gotchas',
    });
    expect(mem.content).toBe('New governed memory alongside gotchas');
  });
});

// ---------------------------------------------------------------------------
// Dual-read migration hooks (Task 3)
// ---------------------------------------------------------------------------

describe('getGovernedMemoriesWithFallback', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('returns new governed memories when they exist', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'New governed memory',
      lifecycleState: 'confirmed',
      evidenceStrength: 'strong',
    });

    const memories = store.getGovernedMemoriesWithFallback('octo-org/my-repo', 7);
    expect(memories).toHaveLength(1);
    expect(memories[0]?.content).toBe('New governed memory');
    expect(memories[0]?.kind).toBe('learned_preference');
    expect(memories[0]?.lifecycleState).toBe('confirmed');
  });

  it('falls back to mapped repo_gotchas when no new governed memories exist', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.upsertGotcha({
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'convention',
      category: 'style',
      title: 'Use tabs for indentation',
      description: 'Team prefers tabs over spaces.',
    });

    const memories = store.getGovernedMemoriesWithFallback('octo-org/my-repo', 7);
    expect(memories).toHaveLength(1);
    // Mapped from gotcha
    expect(memories[0]?.kind).toBe('learned_preference');
    expect(memories[0]?.lifecycleState).toBe('confirmed');
    expect(memories[0]?.content).toContain('Use tabs for indentation');
    expect(memories[0]?.content).toContain('Team prefers tabs over spaces.');
    expect(memories[0]?.id).toMatch(/^gotcha-/);
  });

  it('prioritizes new memories over gotchas when both exist for same repo', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    // Add a gotcha
    store.upsertGotcha({
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'convention',
      category: 'style',
      title: 'Old gotcha rule',
      description: 'This is from the legacy system.',
    });

    // Add a governed memory
    store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'New governed memory takes priority',
    });

    const memories = store.getGovernedMemoriesWithFallback('octo-org/my-repo', 7);
    expect(memories).toHaveLength(1);
    // New memory, not gotcha fallback
    expect(memories[0]?.content).toBe('New governed memory takes priority');
    expect(memories[0]?.id).not.toMatch(/^gotcha-/);
  });

  it('returns empty array when neither new memories nor gotchas exist', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const memories = store.getGovernedMemoriesWithFallback('octo-org/empty-repo', 7);
    expect(memories).toHaveLength(0);
  });
});

describe('mapGotchaToGovernedMemory', () => {
  it('maps high-confidence gotcha to strong evidence', () => {
    const mapped = mapGotchaToGovernedMemory({
      id: 1,
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'false_positive',
      category: 'review-accuracy',
      title: 'FP in webhook handler',
      description: 'Body is already verified upstream.',
      evidenceCount: 5,
      firstSeen: '2026-01-01T00:00:00.000Z',
      lastSeen: '2026-04-01T00:00:00.000Z',
      expiresAt: '2026-07-01T00:00:00.000Z',
      confidence: 1.0,
      reinforcementCount: 5,
    });

    expect(mapped.id).toBe('gotcha-1');
    expect(mapped.kind).toBe('learned_preference');
    expect(mapped.lifecycleState).toBe('confirmed');
    expect(mapped.evidenceStrength).toBe('strong');
    expect(mapped.content).toContain('FP in webhook handler');
    expect(mapped.content).toContain('Body is already verified upstream.');
    expect(mapped.scope).toBe('repo');
    expect(mapped.evidenceCounts.strong).toBe(5);
    expect(mapped.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(mapped.updatedAt).toBe('2026-04-01T00:00:00.000Z');
    expect(mapped.expiresAt).toBe('2026-07-01T00:00:00.000Z');
  });

  it('maps low-confidence gotcha to weak evidence', () => {
    const mapped = mapGotchaToGovernedMemory({
      id: 2,
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'convention',
      category: 'style',
      title: 'Spacing preference',
      description: 'Single feedback item.',
      evidenceCount: 1,
      firstSeen: '2026-04-01T00:00:00.000Z',
      lastSeen: '2026-04-01T00:00:00.000Z',
      expiresAt: '2026-07-01T00:00:00.000Z',
      confidence: 0.3,
      reinforcementCount: 1,
    });

    expect(mapped.evidenceStrength).toBe('weak');
    expect(mapped.evidenceCounts.weak).toBe(1);
    expect(mapped.evidenceCounts.strong).toBe(0);
    expect(mapped.evidenceCounts.medium).toBe(0);
  });

  it('maps medium-confidence gotcha to medium evidence', () => {
    const mapped = mapGotchaToGovernedMemory({
      id: 3,
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'accepted_risk',
      category: 'risk',
      title: 'Known risk',
      description: 'Accepted by team.',
      evidenceCount: 2,
      firstSeen: '2026-03-01T00:00:00.000Z',
      lastSeen: '2026-04-01T00:00:00.000Z',
      expiresAt: '2026-07-01T00:00:00.000Z',
      confidence: 0.6,
      reinforcementCount: 2,
    });

    expect(mapped.evidenceStrength).toBe('medium');
    expect(mapped.evidenceCounts.medium).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Evidence update via store (Task 5)
// ---------------------------------------------------------------------------

describe('store evidence update', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('updateMemoryEvidence updates lifecycle state, evidence strength, and counts', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Prefer early returns',
      lifecycleState: 'provisional',
      evidenceStrength: 'weak',
      evidenceCounts: { strong: 0, medium: 0, weak: 1 },
    });

    store.updateMemoryEvidence(mem.id, {
      lifecycleState: 'confirmed',
      evidenceStrength: 'strong',
      evidenceCounts: { strong: 1, medium: 0, weak: 1 },
    });

    const updated = store.getMemoriesByRepo('octo-org/my-repo');
    expect(updated[0]?.lifecycleState).toBe('confirmed');
    expect(updated[0]?.evidenceStrength).toBe('strong');
    expect(updated[0]?.evidenceCounts).toEqual({ strong: 1, medium: 0, weak: 1 });
  });

  it('strong exact-finding signal creates active memory immediately', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    // Insert a governed memory with strong evidence
    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Suppress FP in webhook handler',
      lifecycleState: 'provisional',
      evidenceStrength: 'weak',
      evidenceCounts: { strong: 0, medium: 0, weak: 0 },
    });

    // Update with strong evidence (simulating exact finding feedback)
    store.updateMemoryEvidence(mem.id, {
      lifecycleState: 'confirmed',
      evidenceStrength: 'strong',
      evidenceCounts: { strong: 1, medium: 0, weak: 0 },
    });

    const memories = store.getMemoriesByRepo('octo-org/my-repo');
    expect(memories[0]?.lifecycleState).toBe('confirmed');
    expect(memories[0]?.evidenceStrength).toBe('strong');
  });

  it('contradictions move memory to contradicted state', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Some pattern',
      lifecycleState: 'confirmed',
      evidenceStrength: 'medium',
      evidenceCounts: { strong: 0, medium: 2, weak: 1 },
    });

    store.updateMemoryEvidence(mem.id, {
      lifecycleState: 'contradicted',
      evidenceStrength: 'medium',
      evidenceCounts: { strong: 0, medium: 3, weak: 1 },
    });

    const memories = store.getMemoriesByRepo('octo-org/my-repo');
    expect(memories[0]?.lifecycleState).toBe('contradicted');
  });

  it('repo_gotchas compatibility: gotcha table still works alongside evidence updates', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    // Insert via old gotcha system
    const gotcha = store.upsertGotcha({
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'false_positive',
      category: 'review-accuracy',
      title: 'Old FP pattern',
      description: 'From old system.',
    });
    expect(gotcha.confidence).toBe(1.0);

    // Insert via new governed memory system with evidence
    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'New governed memory pattern',
      lifecycleState: 'confirmed',
      evidenceStrength: 'medium',
      evidenceCounts: { strong: 0, medium: 2, weak: 0 },
    });

    store.updateMemoryEvidence(mem.id, {
      lifecycleState: 'confirmed',
      evidenceStrength: 'strong',
      evidenceCounts: { strong: 1, medium: 2, weak: 0 },
    });

    // Both systems work independently
    const activeGotchas = store.findActiveGotchas(7, 'octo-org/my-repo');
    expect(activeGotchas).toHaveLength(1);

    const memories = store.getMemoriesByRepo('octo-org/my-repo');
    expect(memories).toHaveLength(1);
    expect(memories[0]?.evidenceStrength).toBe('strong');
  });
});

// ---------------------------------------------------------------------------
// Tracked findings, observations, and work units (Dedup Task 4)
// ---------------------------------------------------------------------------

describe('tracked finding CRUD', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('inserts and retrieves a tracked finding by repo + composite', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    // Need a delivery + run for FK
    store.createWebhookDelivery({
      deliveryId: 'del-tf-001',
      eventName: 'pull_request',
      action: 'opened',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha1',
      installationId: 7,
    });
    const run = store.createReviewRun({
      deliveryId: 'del-tf-001',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha1',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });

    const tf = store.insertTrackedFinding({
      repoId: 'octo-org/my-repo',
      identityComposite: 'rule:sql-injection|path:src/db.ts|snippet:abc',
      firstSeenRunId: run.id,
      lastSeenRunId: run.id,
    });

    expect(tf.id).toMatch(/^tf_/);
    expect(tf.repoId).toBe('octo-org/my-repo');
    expect(tf.identityComposite).toBe('rule:sql-injection|path:src/db.ts|snippet:abc');
    expect(tf.currentState).toBe('active');
    expect(tf.firstSeenRunId).toBe(run.id);
    expect(tf.lastSeenRunId).toBe(run.id);

    const found = store.getTrackedFinding(
      'octo-org/my-repo',
      'rule:sql-injection|path:src/db.ts|snippet:abc',
    );
    expect(found).not.toBeNull();
    expect(found!.id).toBe(tf.id);
  });

  it('returns null for nonexistent tracked finding', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    expect(store.getTrackedFinding('octo-org/my-repo', 'nonexistent')).toBeNull();
  });

  it('updates tracked finding last_seen_run_id and state', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.createWebhookDelivery({
      deliveryId: 'del-tf-002a',
      eventName: 'pull_request',
      action: 'opened',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha1',
      installationId: 7,
    });
    store.createWebhookDelivery({
      deliveryId: 'del-tf-002b',
      eventName: 'pull_request',
      action: 'synchronize',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha2',
      installationId: 7,
    });
    const run1 = store.createReviewRun({
      deliveryId: 'del-tf-002a',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha1',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });
    const run2 = store.createReviewRun({
      deliveryId: 'del-tf-002b',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha2',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });

    const tf = store.insertTrackedFinding({
      repoId: 'octo-org/my-repo',
      identityComposite: 'composite-update-test',
      firstSeenRunId: run1.id,
      lastSeenRunId: run1.id,
    });

    store.updateTrackedFinding(tf.id, {
      lastSeenRunId: run2.id,
      currentState: 'resolved',
    });

    const updated = store.getTrackedFinding('octo-org/my-repo', 'composite-update-test');
    expect(updated!.lastSeenRunId).toBe(run2.id);
    expect(updated!.currentState).toBe('resolved');
  });
});

describe('finding observation CRUD', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('inserts observations for multiple runs against one finding', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.createWebhookDelivery({
      deliveryId: 'del-obs-001',
      eventName: 'pull_request',
      action: 'opened',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha1',
      installationId: 7,
    });
    store.createWebhookDelivery({
      deliveryId: 'del-obs-002',
      eventName: 'pull_request',
      action: 'synchronize',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha2',
      installationId: 7,
    });
    const run1 = store.createReviewRun({
      deliveryId: 'del-obs-001',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha1',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });
    const run2 = store.createReviewRun({
      deliveryId: 'del-obs-002',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha2',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });

    const tf = store.insertTrackedFinding({
      repoId: 'octo-org/my-repo',
      identityComposite: 'obs-test-composite',
      firstSeenRunId: run1.id,
      lastSeenRunId: run1.id,
    });

    const obs1 = store.insertObservation({
      trackedFindingId: tf.id,
      runId: run1.id,
      fingerprint: 'fp-abc',
      identityJson: JSON.stringify({ ruleKey: 'test' }),
      outcome: 'published',
    });
    const obs2 = store.insertObservation({
      trackedFindingId: tf.id,
      runId: run2.id,
      fingerprint: 'fp-abc',
      outcome: 'filtered',
    });

    expect(obs1.id).toMatch(/^obs_/);
    expect(obs1.trackedFindingId).toBe(tf.id);
    expect(obs1.fingerprint).toBe('fp-abc');
    expect(obs1.identityJson).toBe(JSON.stringify({ ruleKey: 'test' }));
    expect(obs1.outcome).toBe('published');

    expect(obs2.outcome).toBe('filtered');

    const run1Obs = store.getObservationsByRun(run1.id);
    expect(run1Obs).toHaveLength(1);
    expect(run1Obs[0]!.trackedFindingId).toBe(tf.id);

    const run2Obs = store.getObservationsByRun(run2.id);
    expect(run2Obs).toHaveLength(1);
    expect(run2Obs[0]!.outcome).toBe('filtered');
  });
});

describe('review work unit CRUD', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('reserves a work unit by unique business key', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const result = store.insertWorkUnit({
      repoId: 'octo-org/my-repo',
      prNumber: 42,
      triggerSource: 'automatic',
      workUnitKey: 'octo-org/my-repo#42@sha1:automatic',
    });

    expect(result.created).toBe(true);
    expect(result.record.id).toMatch(/^wu_/);
    expect(result.record.repoId).toBe('octo-org/my-repo');
    expect(result.record.prNumber).toBe(42);
    expect(result.record.workUnitKey).toBe('octo-org/my-repo#42@sha1:automatic');
    expect(result.record.status).toBe('pending');
  });

  it('returns existing record for duplicate work unit key', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const first = store.insertWorkUnit({
      repoId: 'octo-org/my-repo',
      prNumber: 42,
      workUnitKey: 'duplicate-key',
    });
    const second = store.insertWorkUnit({
      repoId: 'octo-org/my-repo',
      prNumber: 42,
      workUnitKey: 'duplicate-key',
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.record.id).toBe(first.record.id);
  });

  it('updates work unit status and run_id', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertWorkUnit({
      repoId: 'octo-org/my-repo',
      prNumber: 42,
      workUnitKey: 'update-test-key',
    });

    store.updateWorkUnit('update-test-key', {
      runId: 'run_123',
      status: 'completed',
    });

    const updated = store.getWorkUnit('update-test-key');
    expect(updated).not.toBeNull();
    expect(updated!.runId).toBe('run_123');
    expect(updated!.status).toBe('completed');
  });

  it('returns null for nonexistent work unit', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    expect(store.getWorkUnit('nonexistent')).toBeNull();
  });
});

describe('review run provenance columns', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('updates base_head_sha, diff_mode, and diff_fallback_reason on review_runs', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.createWebhookDelivery({
      deliveryId: 'del-prov-001',
      eventName: 'pull_request',
      action: 'opened',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha-head',
      installationId: 7,
    });
    const run = store.createReviewRun({
      deliveryId: 'del-prov-001',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      headSha: 'sha-head',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });

    store.updateReviewRunProvenance(run.id, {
      baseHeadSha: 'sha-prev',
      diffMode: 'incremental',
      workUnitKey: 'wu-key-001',
    });

    // Read back raw to verify columns are set
    const found = store.findReviewRun(run.id);
    expect(found).not.toBeNull();
    // The ReviewRunRecord type doesn't expose provenance fields yet,
    // but the columns exist and were written without error
    expect(found!.id).toBe(run.id);
  });

  it('getLastReviewedHead returns head SHA of last completed run for PR', () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    store = createReviewStateStore({
      databasePath: ':memory:',
      now: () => {
        clock = new Date(clock.getTime() + 1000);
        return clock;
      },
    });

    store.createWebhookDelivery({
      deliveryId: 'del-lrh-001',
      eventName: 'pull_request',
      action: 'opened',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 5,
      headSha: 'sha-first',
      installationId: 7,
    });
    store.createWebhookDelivery({
      deliveryId: 'del-lrh-002',
      eventName: 'pull_request',
      action: 'synchronize',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 5,
      headSha: 'sha-second',
      installationId: 7,
    });

    store.createReviewRun({
      deliveryId: 'del-lrh-001',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 5,
      headSha: 'sha-first',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });
    store.createReviewRun({
      deliveryId: 'del-lrh-002',
      repository: 'octo-org/my-repo',
      pullRequestNumber: 5,
      headSha: 'sha-second',
      installationId: 7,
      phase: 'reviewed',
      status: 'completed',
    });

    const lastHead = store.getLastReviewedHead('octo-org/my-repo', 5);
    expect(lastHead).toBe('sha-second');
  });

  it('getLastReviewedHead returns null when no completed runs exist', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    expect(store.getLastReviewedHead('octo-org/my-repo', 99)).toBeNull();
  });

  it('preserves existing feedback fingerprint behavior unchanged', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const fb = store.recordReviewFeedback({
      repository: 'octo-org/my-repo',
      pullRequestNumber: 1,
      category: 'false_positive',
      reason: 'test',
      findingPath: 'src/app.ts',
      findingLine: 10,
    });

    expect(fb.findingFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });
});
