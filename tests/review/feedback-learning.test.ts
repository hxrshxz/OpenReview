import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createReviewRunner } from '../../src/jobs/review-runner.js';
import { buildAdminOverviewSnapshot } from '../../src/http/runtime-inspection.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';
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
      listReviewFeedback?: (input: {
        repository: string;
        pullRequestNumber: number;
      }) => Array<{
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
    expect(feedbackStore.listReviewFeedback?.({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
    })).toEqual([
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
          getPullRequestDiff: vi.fn().mockResolvedValue(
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
          summary: 'Explicit pull request feedback from maintainers. Treat this as bounded historical context, not authoritative repo policy.',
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
    expect(prompt.user).not.toContain('Instructions: Focus on correctness.\n\nExplicit feedback context');

    const overview = buildAdminOverviewSnapshot(makeTestEnv({ DATABASE_PATH: ':memory:' }), store) as unknown as {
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

    expect(feedbackStore.listReviewFeedback({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      limit: 5,
    })).toEqual([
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
          getPullRequestDiff: vi.fn().mockResolvedValue(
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

    expect(feedbackStore.listReviewFeedback({
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      limit: 20,
    })).toEqual([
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

      expect(() => feedbackStore.recordFeedbackDelivery?.({
        deliveryId: 'delivery-feedback-atomic-001',
        eventName: 'issue_comment',
        action: 'created',
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        installationId: 7,
        category: 'helpful',
        reason: 'The walkthrough was concise.',
      })).toThrow('delivery insert failed');

      expect(store.findWebhookDelivery('delivery-feedback-atomic-001')).toBeNull();
      expect(store.listReviewFeedback({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        limit: 20,
      })).toEqual([]);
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

      expect(() => feedbackStore.recordFeedbackDelivery?.({
        deliveryId: 'delivery-feedback-atomic-002',
        eventName: 'issue_comment',
        action: 'created',
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        installationId: 7,
        category: 'helpful',
        reason: 'Retry should still be safe.',
      })).toThrow('delivery insert failed');

      triggerDb.exec('DROP TRIGGER fail_feedback_delivery_insert_retry');

      expect(feedbackStore.recordFeedbackDelivery?.({
        deliveryId: 'delivery-feedback-atomic-002',
        eventName: 'issue_comment',
        action: 'created',
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        installationId: 7,
        category: 'helpful',
        reason: 'Retry should still be safe.',
      })).toEqual({
        status: 'recorded',
        deliveryId: 'delivery-feedback-atomic-002',
      });

      expect(store.listReviewFeedback({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        limit: 20,
      })).toEqual([
        expect.objectContaining({ reason: 'Retry should still be safe.' }),
      ]);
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

    expect(feedbackStore.recordFeedbackDelivery?.({
      deliveryId: 'delivery-feedback-legacy-001',
      eventName: 'issue_comment',
      action: 'created',
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      installationId: 7,
      category: 'helpful',
      reason: 'Legacy schema upgrade should allow feedback-only rows.',
    })).toEqual({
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
