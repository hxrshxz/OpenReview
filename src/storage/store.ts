import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';

import type { ReviewRequest, ReviewResult } from '../review/review-engine.js';

import { initializeDatabase } from './schema.js';
import {
  MAX_REVIEW_FEEDBACK_PER_PULL_REQUEST,
  mapWebhookDelivery,
  mapReviewRun,
  mapReviewPublication,
  mapReviewFeedback,
  mapRepoIndex,
  mapRepoGotcha,
  isSqliteConstraintError,
  createFindingFingerprint,
} from './mappers.js';

export type ReviewRunPhase = 'collecting_context' | 'queued' | 'reviewed' | 'failed';
export type ReviewRunStatus = 'in_progress' | 'queued' | 'completed' | 'failed';
export type RepoIndexStatus = 'building' | 'ready' | 'failed';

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

export type GotchaPatternType = 'false_positive' | 'convention' | 'accepted_risk' | 'not_helpful';

export interface RepoGotchaRecord {
  readonly id: number;
  readonly installationId: number;
  readonly repo: string;
  readonly patternType: GotchaPatternType;
  readonly category: string;
  readonly title: string;
  readonly description: string;
  readonly filePattern?: string;
  readonly evidenceCount: number;
  readonly firstSeen: string;
  readonly lastSeen: string;
  readonly expiresAt: string;
  readonly confidence: number;
  readonly lastReinforcedAt?: string;
  readonly reinforcementCount: number;
}

export interface UpsertGotchaInput {
  readonly installationId: number;
  readonly repo: string;
  readonly patternType: GotchaPatternType;
  readonly category: string;
  readonly title: string;
  readonly description: string;
  readonly filePattern?: string;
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
  createWebhookDelivery(input: CreateWebhookDeliveryInput): {
    created: boolean;
    record: WebhookDeliveryRecord;
  };
  markWebhookDeliveryAccepted(deliveryId: string, reviewRunId: string): void;
  markWebhookDeliveryFailed(deliveryId: string, errorCode: string, errorMessage: string): void;
  findWebhookDelivery(deliveryId: string): WebhookDeliveryRecord | null;
  createReviewRun(input: CreateReviewRunInput): ReviewRunRecord;
  updateReviewRunContext(
    reviewRunId: string,
    input: { phase: ReviewRunPhase; status: ReviewRunStatus; reviewRequest: ReviewRequest },
  ): void;
  updateReviewRunResult(
    reviewRunId: string,
    input: { phase: ReviewRunPhase; status: ReviewRunStatus; reviewResult: ReviewResult },
  ): void;
  failReviewRun(reviewRunId: string, input: { errorCode: string; errorMessage: string }): void;
  findReviewRun(reviewRunId: string): ReviewRunRecord | null;
  findReviewRunByIdentity(input: {
    repository: string;
    pullRequestNumber: number;
    headSha: string;
  }): ReviewRunRecord | null;
  upsertReviewPublication(input: {
    reviewRunId: string;
    checkRunId?: string;
    summaryCommentId?: string;
    inlineCommentIds?: readonly string[];
    inlineErrorCode?: string;
  }): ReviewPublicationRecord;
  markPublicationSuperseded(reviewRunId: string, supersededByRunId: string): void;
  findReviewPublication(reviewRunId: string): ReviewPublicationRecord | null;
  findLatestPublicationForPullRequest(input: {
    repository: string;
    pullRequestNumber: number;
    excludeReviewRunId?: string;
  }): ReviewPublicationRecord | null;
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
  listReviewFeedback(input: {
    repository: string;
    pullRequestNumber: number;
    limit?: number;
  }): ReviewFeedbackRecord[];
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
  upsertGotcha(input: UpsertGotchaInput): RepoGotchaRecord;
  findActiveGotchas(installationId: number, repo: string): RepoGotchaRecord[];
  aggregateGotchasFromFeedback(installationId: number, repo: string): void;
  getRepoFeedbackStats(repoFullName: string): {
    accepted: number;
    dismissed: number;
    byReason: Record<string, number>;
  };
  close(): void;
}

export function createReviewStateStore(options: CreateReviewStateStoreOptions): ReviewStateStore {
  const now = options.now ?? (() => new Date());
  const db = new Database(options.databasePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  initializeDatabase(db);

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
  const selectAllDeliveries = db.prepare(
    `SELECT * FROM webhook_deliveries ORDER BY received_at DESC LIMIT 200`,
  );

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
  const selectAllRuns = db.prepare(`SELECT * FROM review_runs ORDER BY updated_at DESC LIMIT 200`);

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
  const selectPublicationByRunId = db.prepare(
    `SELECT * FROM review_publications WHERE review_run_id = ?`,
  );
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
  const selectAllPublications = db.prepare(
    `SELECT * FROM review_publications ORDER BY created_at DESC LIMIT 200`,
  );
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
  const recordFeedbackDeliveryTransaction = db.transaction(
    (input: {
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
    },
  );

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

  // --- Gotchas prepared statements ---
  const GOTCHA_DEFAULT_EXPIRY_DAYS = 90;
  const GOTCHA_STRONG_EXPIRY_DAYS = 180;
  const GOTCHA_STRONG_EVIDENCE_THRESHOLD = 10;
  const MAX_ACTIVE_GOTCHAS = 20;

  // We need a unique constraint for upsert to work — add it if missing
  try {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS repo_gotchas_upsert_idx
        ON repo_gotchas (installation_id, repo, pattern_type, category, title)
    `);
  } catch {
    // Index may already exist from a previous run
  }

  const upsertGotchaStmt = db.prepare(`
    INSERT INTO repo_gotchas (
      installation_id, repo, pattern_type, category, title, description, file_pattern,
      evidence_count, first_seen, last_seen, expires_at,
      confidence, last_reinforced_at, reinforcement_count
    ) VALUES (
      @installationId, @repo, @patternType, @category, @title, @description, @filePattern,
      1, @firstSeen, @lastSeen, @expiresAt,
      1.0, @lastReinforcedAt, 1
    )
    ON CONFLICT(installation_id, repo, pattern_type, category, title) DO UPDATE SET
      description = excluded.description,
      file_pattern = COALESCE(excluded.file_pattern, repo_gotchas.file_pattern),
      evidence_count = repo_gotchas.evidence_count + 1,
      last_seen = excluded.last_seen,
      expires_at = CASE
        WHEN repo_gotchas.evidence_count + 1 > ${GOTCHA_STRONG_EVIDENCE_THRESHOLD}
        THEN excluded.expires_at
        ELSE repo_gotchas.expires_at
      END,
      confidence = 1.0,
      last_reinforced_at = excluded.last_reinforced_at,
      reinforcement_count = repo_gotchas.reinforcement_count + 1
  `);

  const selectActiveGotchasStmt = db.prepare(`
    SELECT * FROM repo_gotchas
    WHERE installation_id = @installationId
      AND repo = @repo
      AND expires_at > @now
    ORDER BY evidence_count DESC, last_seen DESC
    LIMIT ${MAX_ACTIVE_GOTCHAS}
  `);

  const selectGotchaByIdentity = db.prepare(`
    SELECT * FROM repo_gotchas
    WHERE installation_id = @installationId
      AND repo = @repo
      AND pattern_type = @patternType
      AND category = @category
      AND title = @title
    LIMIT 1
  `);

  // Count feedback by category for gotcha aggregation
  const countFeedbackByCategory = db.prepare(`
    SELECT category, COUNT(*) as cnt
    FROM review_feedback
    WHERE repository = @repo
    GROUP BY category
  `);

  const selectRecentFeedbackForAggregation = db.prepare(`
    SELECT category, reason, finding_path
    FROM review_feedback
    WHERE repository = @repo
    ORDER BY created_at DESC
    LIMIT 50
  `);

  const selectFeedbackStatsByRepo = db.prepare(`
    SELECT category, reason, COUNT(*) as cnt
    FROM review_feedback
    WHERE repository = @repository
    GROUP BY category, reason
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
        inlineCommentIdsJson: input.inlineCommentIds
          ? JSON.stringify(input.inlineCommentIds)
          : null,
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
      const result = insertFeedback.run({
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

      const insertedRow = db
        .prepare('SELECT * FROM review_feedback WHERE feedback_id = ?')
        .get(result.lastInsertRowid);
      return mapReviewFeedback(insertedRow);
    },

    recordFeedbackDelivery(input) {
      return recordFeedbackDeliveryTransaction(input);
    },

    listReviewFeedback(input) {
      const limit = input.limit ?? 5;

      return selectFeedbackForPullRequest
        .all({
          repository: input.repository,
          pullRequestNumber: input.pullRequestNumber,
          limit,
        })
        .map(mapReviewFeedback)
        .reverse();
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

    upsertGotcha(input) {
      const timestamp = now().toISOString();
      const expiresAt = new Date(
        now().getTime() + GOTCHA_DEFAULT_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();

      upsertGotchaStmt.run({
        installationId: input.installationId,
        repo: input.repo,
        patternType: input.patternType,
        category: input.category,
        title: input.title,
        description: input.description,
        filePattern: input.filePattern ?? null,
        firstSeen: timestamp,
        lastSeen: timestamp,
        expiresAt,
        lastReinforcedAt: timestamp,
      });

      const row = selectGotchaByIdentity.get({
        installationId: input.installationId,
        repo: input.repo,
        patternType: input.patternType,
        category: input.category,
        title: input.title,
      });

      // Extend expiry for strong signals
      const record = mapRepoGotcha(row);
      if (record.evidenceCount > GOTCHA_STRONG_EVIDENCE_THRESHOLD) {
        const strongExpiresAt = new Date(
          now().getTime() + GOTCHA_STRONG_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
        ).toISOString();
        db.prepare(`UPDATE repo_gotchas SET expires_at = @expiresAt WHERE id = @id`).run({
          id: record.id,
          expiresAt: strongExpiresAt,
        });
        return { ...record, expiresAt: strongExpiresAt };
      }

      return record;
    },

    findActiveGotchas(installationId, repo) {
      const rows = selectActiveGotchasStmt.all({
        installationId,
        repo,
        now: now().toISOString(),
      });
      return rows.map(mapRepoGotcha);
    },

    aggregateGotchasFromFeedback(installationId, repo) {
      const counts = countFeedbackByCategory.all({ repo }) as Array<{
        category: string;
        cnt: number;
      }>;
      const countMap = new Map(counts.map((row) => [row.category, row.cnt]));

      const falsePositiveCount = countMap.get('false_positive') ?? 0;
      const helpfulCount = countMap.get('helpful') ?? 0;
      const acceptedRiskCount = countMap.get('accepted_risk') ?? 0;
      const notHelpfulCount = countMap.get('not_helpful') ?? 0;

      // Get recent feedback for description extraction
      const recentFeedback = selectRecentFeedbackForAggregation.all({ repo }) as Array<{
        category: string;
        reason: string;
        finding_path: string | null;
      }>;

      // 3+ false_positive with no helpful counter → suppress finding
      if (falsePositiveCount >= 3 && helpfulCount === 0) {
        const fpFeedback = recentFeedback.filter((f) => f.category === 'false_positive');
        const reason = fpFeedback[0]?.reason ?? 'Frequently marked as false positive';
        const filePattern = fpFeedback[0]?.finding_path ?? null;

        this.upsertGotcha({
          installationId,
          repo,
          patternType: 'false_positive',
          category: 'review-accuracy',
          title: reason.slice(0, 100),
          description: `Suppressed: ${falsePositiveCount} false positive reports with no helpful counterevidence.`,
          ...(filePattern ? { filePattern } : {}),
        });
      }

      // 2+ accepted_risk → add caution note
      if (acceptedRiskCount >= 2) {
        const arFeedback = recentFeedback.filter((f) => f.category === 'accepted_risk');
        const reason = arFeedback[0]?.reason ?? 'Accepted risk pattern';

        this.upsertGotcha({
          installationId,
          repo,
          patternType: 'accepted_risk',
          category: 'risk-acceptance',
          title: reason.slice(0, 100),
          description: `Caution: ${acceptedRiskCount} times marked as accepted risk.`,
        });
      }

      // 3+ not_helpful → convention
      if (notHelpfulCount >= 3) {
        const nhFeedback = recentFeedback.filter((f) => f.category === 'not_helpful');
        const reason = nhFeedback[0]?.reason ?? 'Not helpful pattern';

        this.upsertGotcha({
          installationId,
          repo,
          patternType: 'not_helpful',
          category: 'review-relevance',
          title: reason.slice(0, 100),
          description: `Convention: ${notHelpfulCount} times marked as not helpful.`,
        });
      }

      // Conflicting signals → no gotcha (skip if both helpful and false_positive are high)
    },

    getRepoFeedbackStats(repoFullName) {
      const ACCEPTED_CATEGORIES = new Set(['helpful', 'accepted_risk']);
      const DISMISSED_CATEGORIES = new Set(['false_positive', 'not_helpful', 'ignore']);

      const rows = selectFeedbackStatsByRepo.all({ repository: repoFullName }) as Array<{
        category: string;
        reason: string;
        cnt: number;
      }>;

      let accepted = 0;
      let dismissed = 0;
      const byReason: Record<string, number> = {};

      for (const row of rows) {
        if (ACCEPTED_CATEGORIES.has(row.category)) {
          accepted += row.cnt;
        } else if (DISMISSED_CATEGORIES.has(row.category)) {
          dismissed += row.cnt;
        }
        byReason[row.reason] = (byReason[row.reason] ?? 0) + row.cnt;
      }

      return { accepted, dismissed, byReason };
    },

    close() {
      db.close();
    },
  };
}
