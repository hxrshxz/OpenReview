import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';

import type { ReviewRequest, ReviewResult } from '../review/review-engine.js';

export type ReviewRunPhase = 'collecting_context' | 'queued' | 'reviewed' | 'failed';
export type ReviewRunStatus = 'in_progress' | 'queued' | 'completed' | 'failed';
export type RepoIndexStatus = 'building' | 'ready' | 'failed';
const MAX_REVIEW_FEEDBACK_PER_PULL_REQUEST = 5;

export interface WebhookDeliveryRecord {
  readonly deliveryId: string;
  readonly eventName: string;
  readonly action: string;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha?: string;
  readonly installationId: number;
  readonly status: 'accepted' | 'ignored' | 'recorded' | 'failed';
  readonly reviewRunId?: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly receivedAt: string;
}

export interface ReviewRunRecord {
  readonly id: string;
  readonly deliveryId: string;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly installationId: number;
  readonly phase: ReviewRunPhase;
  readonly status: ReviewRunStatus;
  readonly reviewRequest?: ReviewRequest;
  readonly reviewResult?: ReviewResult;
  readonly lastErrorCode?: string;
  readonly lastErrorMessage?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ReviewPublicationRecord {
  readonly reviewRunId: string;
  readonly checkRunId?: string;
  readonly summaryCommentId?: string;
  readonly inlineCommentIds?: readonly string[];
  readonly inlineErrorCode?: string;
  readonly supersededByRunId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ReviewFeedbackRecord {
  readonly category: 'false_positive' | 'accepted_risk' | 'ignore' | 'helpful' | 'not_helpful';
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly reason: string;
  readonly findingPath?: string;
  readonly findingLine?: number;
  readonly findingFingerprint?: string;
  readonly createdAt: string;
}

export interface RepoIndexRecord {
  readonly repository: string;
  readonly headSha: string;
  readonly treeJson: string;
  readonly nodeCount: number;
  readonly status: RepoIndexStatus;
  readonly errorMessage?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateReviewStateStoreOptions {
  readonly databasePath: string;
  readonly now?: () => Date;
}

export interface CreateWebhookDeliveryInput {
  readonly deliveryId: string;
  readonly eventName: string;
  readonly action: string;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha?: string;
  readonly installationId: number;
  readonly status?: WebhookDeliveryRecord['status'];
}

export interface CreateReviewRunInput {
  readonly id?: string;
  readonly deliveryId: string;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly installationId: number;
  readonly phase: ReviewRunPhase;
  readonly status: ReviewRunStatus;
}

export interface ReviewStateStore {
  createWebhookDelivery(input: CreateWebhookDeliveryInput): { created: boolean; record: WebhookDeliveryRecord };
  markWebhookDeliveryAccepted(deliveryId: string, reviewRunId: string): void;
  markWebhookDeliveryFailed(deliveryId: string, errorCode: string, errorMessage: string): void;
  findWebhookDelivery(deliveryId: string): WebhookDeliveryRecord | null;
  createReviewRun(input: CreateReviewRunInput): ReviewRunRecord;
  updateReviewRunContext(reviewRunId: string, input: { phase: ReviewRunPhase; status: ReviewRunStatus; reviewRequest: ReviewRequest }): void;
  updateReviewRunResult(reviewRunId: string, input: { phase: ReviewRunPhase; status: ReviewRunStatus; reviewResult: ReviewResult }): void;
  failReviewRun(reviewRunId: string, input: { errorCode: string; errorMessage: string }): void;
  findReviewRun(reviewRunId: string): ReviewRunRecord | null;
  findReviewRunByIdentity(input: { repository: string; pullRequestNumber: number; headSha: string }): ReviewRunRecord | null;
  upsertReviewPublication(input: {
    reviewRunId: string;
    checkRunId?: string;
    summaryCommentId?: string;
    inlineCommentIds?: readonly string[];
    inlineErrorCode?: string;
  }): ReviewPublicationRecord;
  markPublicationSuperseded(reviewRunId: string, supersededByRunId: string): void;
  findReviewPublication(reviewRunId: string): ReviewPublicationRecord | null;
  findLatestPublicationForPullRequest(input: { repository: string; pullRequestNumber: number; excludeReviewRunId?: string }): ReviewPublicationRecord | null;
  recordReviewFeedback(input: {
    repository: string;
    pullRequestNumber: number;
    category: ReviewFeedbackRecord['category'];
    reason: string;
    findingPath?: string;
    findingLine?: number;
  }): ReviewFeedbackRecord;
  recordFeedbackDelivery(input: {
    deliveryId: string;
    eventName: string;
    action: string;
    repository: string;
    pullRequestNumber: number;
    installationId: number;
    category: ReviewFeedbackRecord['category'];
    reason: string;
    findingPath?: string;
    findingLine?: number;
  }): { status: 'recorded' | 'duplicate'; deliveryId: string };
  listReviewFeedback(input: { repository: string; pullRequestNumber: number; limit?: number }): ReviewFeedbackRecord[];
  listRecentReviewFeedback(limit?: number): ReviewFeedbackRecord[];
  listWebhookDeliveries(): WebhookDeliveryRecord[];
  listReviewRuns(): ReviewRunRecord[];
  listReviewPublications(): ReviewPublicationRecord[];
  upsertRepoIndex(input: {
    repository: string;
    headSha: string;
    treeJson: string;
    nodeCount: number;
    status: RepoIndexStatus;
    errorMessage?: string;
  }): RepoIndexRecord;
  findRepoIndex(repository: string): RepoIndexRecord | null;
  updateRepoIndexStatus(repository: string, status: RepoIndexStatus, errorMessage?: string): void;
  close(): void;
}

export function createReviewStateStore(options: CreateReviewStateStoreOptions): ReviewStateStore {
  const now = options.now ?? (() => new Date());
  const db = new Database(options.databasePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      delivery_id TEXT PRIMARY KEY,
      event_name TEXT NOT NULL,
      action TEXT NOT NULL,
      repository TEXT NOT NULL,
      pull_request_number INTEGER NOT NULL,
      head_sha TEXT,
      installation_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      review_run_id TEXT,
      error_code TEXT,
      error_message TEXT,
      received_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_runs (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      repository TEXT NOT NULL,
      pull_request_number INTEGER NOT NULL,
      head_sha TEXT NOT NULL,
      installation_id INTEGER NOT NULL,
      phase TEXT NOT NULL,
      status TEXT NOT NULL,
      review_request_json TEXT,
      review_result_json TEXT,
      last_error_code TEXT,
      last_error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (delivery_id) REFERENCES webhook_deliveries (delivery_id)
    );

    CREATE INDEX IF NOT EXISTS review_runs_identity_idx
      ON review_runs (repository, pull_request_number, head_sha);

    CREATE TABLE IF NOT EXISTS review_publications (
      review_run_id TEXT PRIMARY KEY,
      check_run_id TEXT,
      summary_comment_id TEXT,
      inline_comment_ids_json TEXT,
      inline_error_code TEXT,
      superseded_by_run_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (review_run_id) REFERENCES review_runs (id)
    );

    CREATE TABLE IF NOT EXISTS review_feedback (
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

    CREATE INDEX IF NOT EXISTS review_feedback_repo_pr_idx
      ON review_feedback (repository, pull_request_number, created_at DESC, feedback_id DESC);

    CREATE TABLE IF NOT EXISTS repo_index (
      repository TEXT PRIMARY KEY,
      head_sha TEXT NOT NULL,
      tree_json TEXT NOT NULL,
      node_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'building',
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  ensureWebhookDeliveriesHeadShaNullable(db);

  ensureColumn(db, 'review_publications', 'inline_comment_ids_json', 'TEXT');
  ensureColumn(db, 'review_publications', 'inline_error_code', 'TEXT');
  ensureColumn(db, 'review_publications', 'superseded_by_run_id', 'TEXT');

  const insertDelivery = db.prepare(`
    INSERT INTO webhook_deliveries (
      delivery_id, event_name, action, repository, pull_request_number, head_sha, installation_id, status, received_at
    ) VALUES (
      @deliveryId, @eventName, @action, @repository, @pullRequestNumber, @headSha, @installationId, @status, @receivedAt
    )
  `);

  const selectDeliveryById = db.prepare(`SELECT * FROM webhook_deliveries WHERE delivery_id = ?`);
  const updateDeliveryAccepted = db.prepare(`
    UPDATE webhook_deliveries
    SET status = 'accepted', review_run_id = @reviewRunId, error_code = NULL, error_message = NULL
    WHERE delivery_id = @deliveryId
  `);
  const updateDeliveryFailed = db.prepare(`
    UPDATE webhook_deliveries
    SET status = 'failed', error_code = @errorCode, error_message = @errorMessage
    WHERE delivery_id = @deliveryId
  `);
  const selectAllDeliveries = db.prepare(`SELECT * FROM webhook_deliveries ORDER BY received_at ASC`);

  const insertRun = db.prepare(`
    INSERT INTO review_runs (
      id, delivery_id, repository, pull_request_number, head_sha, installation_id, phase, status, created_at, updated_at
    ) VALUES (
      @id, @deliveryId, @repository, @pullRequestNumber, @headSha, @installationId, @phase, @status, @createdAt, @updatedAt
    )
  `);
  const selectRunById = db.prepare(`SELECT * FROM review_runs WHERE id = ?`);
  const selectRunByIdentity = db.prepare(`
    SELECT * FROM review_runs
    WHERE repository = @repository AND pull_request_number = @pullRequestNumber AND head_sha = @headSha
    LIMIT 1
  `);
  const updateRunContext = db.prepare(`
    UPDATE review_runs
    SET phase = @phase,
        status = @status,
        review_request_json = @reviewRequestJson,
        updated_at = @updatedAt,
        last_error_code = NULL,
        last_error_message = NULL
    WHERE id = @reviewRunId
  `);
  const updateRunResult = db.prepare(`
    UPDATE review_runs
    SET phase = @phase,
        status = @status,
        review_result_json = @reviewResultJson,
        updated_at = @updatedAt,
        last_error_code = NULL,
        last_error_message = NULL
    WHERE id = @reviewRunId
  `);
  const failRun = db.prepare(`
    UPDATE review_runs
    SET phase = 'failed',
        status = 'failed',
        updated_at = @updatedAt,
        last_error_code = @errorCode,
        last_error_message = @errorMessage
    WHERE id = @reviewRunId
  `);
  const selectAllRuns = db.prepare(`SELECT * FROM review_runs ORDER BY created_at ASC`);

  const upsertPublication = db.prepare(`
    INSERT INTO review_publications (
      review_run_id,
      check_run_id,
      summary_comment_id,
      inline_comment_ids_json,
      inline_error_code,
      created_at,
      updated_at
    )
    VALUES (
      @reviewRunId,
      @checkRunId,
      @summaryCommentId,
      @inlineCommentIdsJson,
      @inlineErrorCode,
      @createdAt,
      @updatedAt
    )
    ON CONFLICT(review_run_id) DO UPDATE SET
      check_run_id = COALESCE(excluded.check_run_id, review_publications.check_run_id),
      summary_comment_id = COALESCE(excluded.summary_comment_id, review_publications.summary_comment_id),
      inline_comment_ids_json = COALESCE(excluded.inline_comment_ids_json, review_publications.inline_comment_ids_json),
      inline_error_code = COALESCE(excluded.inline_error_code, review_publications.inline_error_code),
      updated_at = excluded.updated_at
  `);
  const markPublicationSuperseded = db.prepare(`
    UPDATE review_publications
    SET superseded_by_run_id = @supersededByRunId,
        updated_at = @updatedAt
    WHERE review_run_id = @reviewRunId
  `);
  const selectPublicationByRunId = db.prepare(`SELECT * FROM review_publications WHERE review_run_id = ?`);
  const selectLatestPublicationForPullRequest = db.prepare(`
    SELECT rp.*
    FROM review_publications rp
    INNER JOIN review_runs rr ON rr.id = rp.review_run_id
    WHERE rr.repository = @repository
      AND rr.pull_request_number = @pullRequestNumber
      AND (@excludeReviewRunId IS NULL OR rp.review_run_id != @excludeReviewRunId)
    ORDER BY rr.created_at DESC
    LIMIT 1
  `);
  const selectAllPublications = db.prepare(`SELECT * FROM review_publications ORDER BY created_at ASC`);
  const insertFeedback = db.prepare(`
    INSERT INTO review_feedback (
      repository,
      pull_request_number,
      category,
      reason,
      finding_path,
      finding_line,
      finding_fingerprint,
      created_at
    ) VALUES (
      @repository,
      @pullRequestNumber,
      @category,
      @reason,
      @findingPath,
      @findingLine,
      @findingFingerprint,
      @createdAt
    )
  `);
  const selectFeedbackForPullRequest = db.prepare(`
    SELECT * FROM review_feedback
    WHERE repository = @repository AND pull_request_number = @pullRequestNumber
    ORDER BY created_at DESC, feedback_id DESC
    LIMIT @limit
  `);
  const selectRecentFeedback = db.prepare(`
    SELECT * FROM review_feedback
    ORDER BY created_at DESC, feedback_id DESC
    LIMIT ?
  `);
  const pruneFeedbackForPullRequest = db.prepare(`
    DELETE FROM review_feedback
    WHERE feedback_id IN (
      SELECT feedback_id FROM review_feedback
      WHERE repository = @repository AND pull_request_number = @pullRequestNumber
      ORDER BY created_at DESC, feedback_id DESC
      LIMIT -1 OFFSET @limit
    )
  `);
  const recordFeedbackDeliveryTransaction = db.transaction((input: {
    deliveryId: string;
    eventName: string;
    action: string;
    repository: string;
    pullRequestNumber: number;
    installationId: number;
    category: ReviewFeedbackRecord['category'];
    reason: string;
    findingPath?: string;
    findingLine?: number;
  }): { status: 'recorded' | 'duplicate'; deliveryId: string } => {
    const existing = selectDeliveryById.get(input.deliveryId);
    if (existing) {
      return {
        status: 'duplicate',
        deliveryId: input.deliveryId,
      };
    }

    const createdAt = now().toISOString();
    insertFeedback.run({
      repository: input.repository,
      pullRequestNumber: input.pullRequestNumber,
      category: input.category,
      reason: input.reason,
      findingPath: input.findingPath ?? null,
      findingLine: input.findingLine ?? null,
      findingFingerprint: createFindingFingerprint(input.findingPath, input.findingLine),
      createdAt,
    });
    pruneFeedbackForPullRequest.run({
      repository: input.repository,
      pullRequestNumber: input.pullRequestNumber,
      limit: MAX_REVIEW_FEEDBACK_PER_PULL_REQUEST,
    });

    insertDelivery.run({
      deliveryId: input.deliveryId,
      eventName: input.eventName,
      action: input.action,
      repository: input.repository,
      pullRequestNumber: input.pullRequestNumber,
      headSha: null,
      installationId: input.installationId,
      status: 'recorded',
      receivedAt: now().toISOString(),
    });

    return {
      status: 'recorded',
      deliveryId: input.deliveryId,
    };
  });

  const upsertRepoIndex = db.prepare(`
    INSERT INTO repo_index (
      repository, head_sha, tree_json, node_count, status, error_message, created_at, updated_at
    ) VALUES (
      @repository, @headSha, @treeJson, @nodeCount, @status, @errorMessage, @createdAt, @updatedAt
    )
    ON CONFLICT(repository) DO UPDATE SET
      head_sha = excluded.head_sha,
      tree_json = excluded.tree_json,
      node_count = excluded.node_count,
      status = excluded.status,
      error_message = excluded.error_message,
      updated_at = excluded.updated_at
  `);
  const selectRepoIndex = db.prepare(`SELECT * FROM repo_index WHERE repository = ?`);
  const updateRepoIndexStatusStmt = db.prepare(`
    UPDATE repo_index
    SET status = @status,
        error_message = @errorMessage,
        updated_at = @updatedAt
    WHERE repository = @repository
  `);

  return {
    createWebhookDelivery(input) {
      const receivedAt = now().toISOString();

      try {
        insertDelivery.run({
          ...input,
          headSha: input.headSha ?? null,
          status: input.status ?? 'accepted',
          receivedAt,
        });

        return {
          created: true,
          record: mapWebhookDelivery(selectDeliveryById.get(input.deliveryId)),
        };
      } catch (error) {
        if (isSqliteConstraintError(error)) {
          const existing = mapWebhookDelivery(selectDeliveryById.get(input.deliveryId));
          return { created: false, record: existing };
        }

        throw error;
      }
    },

    markWebhookDeliveryAccepted(deliveryId, reviewRunId) {
      updateDeliveryAccepted.run({ deliveryId, reviewRunId });
    },

    markWebhookDeliveryFailed(deliveryId, errorCode, errorMessage) {
      updateDeliveryFailed.run({ deliveryId, errorCode, errorMessage });
    },

    findWebhookDelivery(deliveryId) {
      const row = selectDeliveryById.get(deliveryId);
      return row ? mapWebhookDelivery(row) : null;
    },

    createReviewRun(input) {
      const timestamp = now().toISOString();
      const id = input.id ?? `run_${randomUUID()}`;

      insertRun.run({
        ...input,
        id,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      return mapReviewRun(selectRunById.get(id));
    },

    updateReviewRunContext(reviewRunId, input) {
      updateRunContext.run({
        reviewRunId,
        phase: input.phase,
        status: input.status,
        reviewRequestJson: JSON.stringify(input.reviewRequest),
        updatedAt: now().toISOString(),
      });
    },

    updateReviewRunResult(reviewRunId, input) {
      updateRunResult.run({
        reviewRunId,
        phase: input.phase,
        status: input.status,
        reviewResultJson: JSON.stringify(input.reviewResult),
        updatedAt: now().toISOString(),
      });
    },

    failReviewRun(reviewRunId, input) {
      failRun.run({
        reviewRunId,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        updatedAt: now().toISOString(),
      });
    },

    findReviewRun(reviewRunId) {
      const row = selectRunById.get(reviewRunId);
      return row ? mapReviewRun(row) : null;
    },

    findReviewRunByIdentity(input) {
      const row = selectRunByIdentity.get(input);
      return row ? mapReviewRun(row) : null;
    },

    upsertReviewPublication(input) {
      const timestamp = now().toISOString();
      upsertPublication.run({
        reviewRunId: input.reviewRunId,
        checkRunId: input.checkRunId ?? null,
        summaryCommentId: input.summaryCommentId ?? null,
        inlineCommentIdsJson: input.inlineCommentIds ? JSON.stringify(input.inlineCommentIds) : null,
        inlineErrorCode: input.inlineErrorCode ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      return mapReviewPublication(selectPublicationByRunId.get(input.reviewRunId));
    },

    markPublicationSuperseded(reviewRunId, supersededByRunId) {
      markPublicationSuperseded.run({
        reviewRunId,
        supersededByRunId,
        updatedAt: now().toISOString(),
      });
    },

    findReviewPublication(reviewRunId) {
      const row = selectPublicationByRunId.get(reviewRunId);
      return row ? mapReviewPublication(row) : null;
    },

    findLatestPublicationForPullRequest(input) {
      const row = selectLatestPublicationForPullRequest.get({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
        excludeReviewRunId: input.excludeReviewRunId ?? null,
      });
      return row ? mapReviewPublication(row) : null;
    },

    recordReviewFeedback(input) {
      const createdAt = now().toISOString();
      insertFeedback.run({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
        category: input.category,
        reason: input.reason,
        findingPath: input.findingPath ?? null,
        findingLine: input.findingLine ?? null,
        findingFingerprint: createFindingFingerprint(input.findingPath, input.findingLine),
        createdAt,
      });
      pruneFeedbackForPullRequest.run({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
        limit: MAX_REVIEW_FEEDBACK_PER_PULL_REQUEST,
      });

      return mapReviewFeedback(selectRecentFeedback.get(1));
    },

    recordFeedbackDelivery(input) {
      return recordFeedbackDeliveryTransaction(input);
    },

    listReviewFeedback(input) {
      const limit = input.limit ?? 5;

      return selectFeedbackForPullRequest.all({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
        limit,
      }).map(mapReviewFeedback).reverse();
    },

    listRecentReviewFeedback(limit = 8) {
      return selectRecentFeedback.all(limit).map(mapReviewFeedback);
    },

    listWebhookDeliveries() {
      return selectAllDeliveries.all().map(mapWebhookDelivery);
    },

    listReviewRuns() {
      return selectAllRuns.all().map(mapReviewRun);
    },

    listReviewPublications() {
      return selectAllPublications.all().map(mapReviewPublication);
    },

    upsertRepoIndex(input) {
      const timestamp = now().toISOString();
      upsertRepoIndex.run({
        repository: input.repository,
        headSha: input.headSha,
        treeJson: input.treeJson,
        nodeCount: input.nodeCount,
        status: input.status,
        errorMessage: input.errorMessage ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return mapRepoIndex(selectRepoIndex.get(input.repository));
    },

    findRepoIndex(repository) {
      const row = selectRepoIndex.get(repository);
      return row ? mapRepoIndex(row) : null;
    },

    updateRepoIndexStatus(repository, status, errorMessage) {
      updateRepoIndexStatusStmt.run({
        repository,
        status,
        errorMessage: errorMessage ?? null,
        updatedAt: now().toISOString(),
      });
    },

    close() {
      db.close();
    },
  };
}

function mapWebhookDelivery(row: unknown): WebhookDeliveryRecord {
  const record = row as Record<string, unknown>;

  return {
    deliveryId: String(record.delivery_id),
    eventName: String(record.event_name),
    action: String(record.action),
    repository: String(record.repository),
    pullRequestNumber: Number(record.pull_request_number),
    ...(typeof record.head_sha === 'string' ? { headSha: record.head_sha } : {}),
    installationId: Number(record.installation_id),
    status: record.status as WebhookDeliveryRecord['status'],
    ...(typeof record.review_run_id === 'string' ? { reviewRunId: record.review_run_id } : {}),
    ...(typeof record.error_code === 'string' ? { errorCode: record.error_code } : {}),
    ...(typeof record.error_message === 'string' ? { errorMessage: record.error_message } : {}),
    receivedAt: String(record.received_at),
  };
}

function mapReviewRun(row: unknown): ReviewRunRecord {
  const record = row as Record<string, unknown>;
  const reviewRequestJson = typeof record.review_request_json === 'string' ? record.review_request_json : null;
  const reviewResultJson = typeof record.review_result_json === 'string' ? record.review_result_json : null;

  return {
    id: String(record.id),
    deliveryId: String(record.delivery_id),
    repository: String(record.repository),
    pullRequestNumber: Number(record.pull_request_number),
    headSha: String(record.head_sha),
    installationId: Number(record.installation_id),
    phase: record.phase as ReviewRunPhase,
    status: record.status as ReviewRunStatus,
    ...(reviewRequestJson ? { reviewRequest: JSON.parse(reviewRequestJson) as ReviewRequest } : {}),
    ...(reviewResultJson ? { reviewResult: JSON.parse(reviewResultJson) as ReviewResult } : {}),
    ...(typeof record.last_error_code === 'string' ? { lastErrorCode: record.last_error_code } : {}),
    ...(typeof record.last_error_message === 'string' ? { lastErrorMessage: record.last_error_message } : {}),
    createdAt: String(record.created_at),
    updatedAt: String(record.updated_at),
  };
}

function mapReviewPublication(row: unknown): ReviewPublicationRecord {
  const record = row as Record<string, unknown>;
  const inlineCommentIdsJson = typeof record.inline_comment_ids_json === 'string' ? record.inline_comment_ids_json : null;

  return {
    reviewRunId: String(record.review_run_id),
    ...(typeof record.check_run_id === 'string' ? { checkRunId: record.check_run_id } : {}),
    ...(typeof record.summary_comment_id === 'string' ? { summaryCommentId: record.summary_comment_id } : {}),
    ...(inlineCommentIdsJson ? { inlineCommentIds: JSON.parse(inlineCommentIdsJson) as string[] } : {}),
    ...(typeof record.inline_error_code === 'string' ? { inlineErrorCode: record.inline_error_code } : {}),
    ...(typeof record.superseded_by_run_id === 'string' ? { supersededByRunId: record.superseded_by_run_id } : {}),
    createdAt: String(record.created_at),
    updatedAt: String(record.updated_at),
  };
}

function mapReviewFeedback(row: unknown): ReviewFeedbackRecord {
  const record = row as Record<string, unknown>;

  return {
    category: record.category as ReviewFeedbackRecord['category'],
    repository: String(record.repository),
    pullRequestNumber: Number(record.pull_request_number),
    reason: String(record.reason),
    ...(typeof record.finding_path === 'string' ? { findingPath: record.finding_path } : {}),
    ...(typeof record.finding_line === 'number' ? { findingLine: record.finding_line } : {}),
    ...(typeof record.finding_fingerprint === 'string' ? { findingFingerprint: record.finding_fingerprint } : {}),
    createdAt: String(record.created_at),
  };
}

function mapRepoIndex(row: unknown): RepoIndexRecord {
  const record = row as Record<string, unknown>;

  return {
    repository: String(record.repository),
    headSha: String(record.head_sha),
    treeJson: String(record.tree_json),
    nodeCount: Number(record.node_count),
    status: record.status as RepoIndexStatus,
    ...(typeof record.error_message === 'string' ? { errorMessage: record.error_message } : {}),
    createdAt: String(record.created_at),
    updatedAt: String(record.updated_at),
  };
}

function ensureColumn(db: Database.Database, table: string, column: string, type: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<Record<string, unknown>>;
  const hasColumn = columns.some((entry) => entry.name === column);
  if (!hasColumn) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

function ensureWebhookDeliveriesHeadShaNullable(db: Database.Database): void {
  const columns = db.prepare('PRAGMA table_info(webhook_deliveries)').all() as Array<Record<string, unknown>>;
  const headShaColumn = columns.find((entry) => entry.name === 'head_sha');
  if (!headShaColumn || Number(headShaColumn.notnull) === 0) {
    return;
  }

  db.pragma('foreign_keys = OFF');

  db.exec(`
    CREATE TABLE webhook_deliveries_new (
      delivery_id TEXT PRIMARY KEY,
      event_name TEXT NOT NULL,
      action TEXT NOT NULL,
      repository TEXT NOT NULL,
      pull_request_number INTEGER NOT NULL,
      head_sha TEXT,
      installation_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      review_run_id TEXT,
      error_code TEXT,
      error_message TEXT,
      received_at TEXT NOT NULL
    );

    INSERT INTO webhook_deliveries_new (
      delivery_id,
      event_name,
      action,
      repository,
      pull_request_number,
      head_sha,
      installation_id,
      status,
      review_run_id,
      error_code,
      error_message,
      received_at
    )
    SELECT
      delivery_id,
      event_name,
      action,
      repository,
      pull_request_number,
      head_sha,
      installation_id,
      status,
      review_run_id,
      error_code,
      error_message,
      received_at
    FROM webhook_deliveries;

    DROP TABLE webhook_deliveries;
    ALTER TABLE webhook_deliveries_new RENAME TO webhook_deliveries;
  `);

  db.pragma('foreign_keys = ON');
}

function isSqliteConstraintError(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

function createFindingFingerprint(path: string | undefined, line: number | undefined): string | null {
  if (!path || typeof line !== 'number') {
    return null;
  }

  return createHash('sha256').update(`${path}:${line}`).digest('hex');
}
