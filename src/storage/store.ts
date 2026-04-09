import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';

import type { ReviewRequest, ReviewResult } from '../review/review-engine.js';
import type {
  SecurityFindingStateRecord,
  SecurityFindingType,
  SecuritySuppressionState,
} from '../review/contracts.js';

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
  rowToGovernedMemory,
  rowToSuppression,
  rowToExemplar,
  mapGotchaToGovernedMemory,
  mapTrackedFindingRow,
  mapFindingObservationRow,
  mapWorkUnitRow,
  mapPublicationProjectionRow,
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

// ---------------------------------------------------------------------------
// Governed memory record types
// ---------------------------------------------------------------------------

import type {
  MemoryKind,
  MemoryLifecycleState,
  EvidenceStrength,
  EvidenceCounts,
  GovernedMemory,
} from '../review/contracts.js';

export interface GovernedMemoryRecord {
  readonly id: string;
  readonly repoId: string;
  readonly kind: MemoryKind;
  readonly lifecycleState: MemoryLifecycleState;
  readonly evidenceStrength: EvidenceStrength;
  readonly content: string;
  readonly scope: GovernedMemory['scope'];
  readonly evidenceCounts: EvidenceCounts;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expiresAt?: string;
}

export interface SuppressionRecord {
  readonly id: string;
  readonly repoId: string;
  readonly memoryId?: string;
  readonly reason: string;
  readonly actor: string;
  readonly scope: 'baseline' | 'finding' | 'pattern';
  readonly status: 'active' | 'expired' | 'revoked';
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly fingerprint?: string;
  readonly pathPattern?: string;
  readonly category?: string;
  readonly title?: string;
}

export interface ExemplarRecord {
  readonly id: string;
  readonly repoId: string;
  readonly memoryId?: string;
  readonly findingFingerprint?: string;
  readonly outcome: string;
  readonly reviewRunId?: string;
  readonly severity?: string;
  readonly category?: string;
  readonly title?: string;
  readonly path?: string;
  readonly line?: number;
  readonly bodyHash?: string;
  readonly feedbackActor?: string;
  readonly createdAt: string;
  readonly updatedAt?: string;
}

export interface RepoMemoryEmbeddingRecord {
  readonly repository: string;
  readonly headSha: string;
  readonly sourcePath: string;
  readonly contentHash: string;
  readonly embeddingJson: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RepoFileCoChangeScore {
  readonly path: string;
  readonly score: number;
}

// ---------------------------------------------------------------------------
// Tracked finding record types (Dedup Task 4)
// ---------------------------------------------------------------------------

export type TrackedFindingState = 'active' | 'resolved' | 'suppressed';

export interface TrackedFindingRecord {
  readonly id: string;
  readonly repoId: string;
  readonly identityComposite: string;
  readonly firstSeenRunId: string;
  readonly lastSeenRunId: string;
  readonly currentState: TrackedFindingState;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface FindingObservationRecord {
  readonly id: string;
  readonly trackedFindingId: string;
  readonly runId: string;
  readonly fingerprint?: string;
  readonly identityJson?: string;
  readonly outcome: string;
  readonly observedAt: string;
}

export type WorkUnitStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export interface ReviewWorkUnitRecord {
  readonly id: string;
  readonly repoId: string;
  readonly prNumber: number;
  readonly triggerSource: string;
  readonly workUnitKey: string;
  readonly runId?: string;
  readonly status: WorkUnitStatus;
  readonly createdAt: string;
}

// ---------------------------------------------------------------------------
// Publication projection record types (Dedup Task 8)
// ---------------------------------------------------------------------------

export type ProjectionCommentType = 'inline' | 'summary';
export type ProjectionStatus = 'active' | 'superseded' | 'hidden';

export interface PublicationProjectionRecord {
  readonly id: string;
  readonly trackedFindingId: string;
  readonly reviewRunId: string;
  readonly commentId?: string;
  readonly commentType: ProjectionCommentType;
  readonly projectionKey: string;
  readonly status: ProjectionStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type DiffMode = 'incremental' | 'full';
export type DiffFallbackReason =
  | 'no_previous_head'
  | 'compare_failed'
  | 'ancestry_lost'
  | 'force_full';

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

  // --- Governed memory methods ---
  insertMemory(input: {
    id?: string;
    repoId: string;
    kind: MemoryKind;
    lifecycleState?: MemoryLifecycleState;
    evidenceStrength?: EvidenceStrength;
    content: string;
    scope?: GovernedMemory['scope'];
    evidenceCounts?: EvidenceCounts;
    expiresAt?: string;
  }): GovernedMemoryRecord;
  getMemoriesByRepo(repoId: string): GovernedMemoryRecord[];
  updateMemoryState(
    memoryId: string,
    state: MemoryLifecycleState,
    evidenceCounts?: EvidenceCounts,
  ): void;
  updateMemoryEvidence(
    memoryId: string,
    update: {
      lifecycleState: MemoryLifecycleState;
      evidenceStrength: EvidenceStrength;
      evidenceCounts: EvidenceCounts;
    },
  ): void;
  insertSuppression(input: {
    id?: string;
    repoId: string;
    memoryId?: string;
    reason: string;
    actor?: string;
    scope?: SuppressionRecord['scope'];
    status?: SuppressionRecord['status'];
    expiresAt?: string;
    fingerprint?: string;
    pathPattern?: string;
    category?: string;
    title?: string;
  }): SuppressionRecord;
  getActiveSuppressions(repoId: string): SuppressionRecord[];
  insertExemplar(input: {
    id?: string;
    repoId: string;
    memoryId?: string;
    findingFingerprint?: string;
    outcome: string;
    reviewRunId?: string;
  }): ExemplarRecord;
  getExemplarsByRepo(repoId: string): ExemplarRecord[];

  // --- Exemplar persistence methods (Task 8) ---
  upsertExemplar(input: {
    repoId: string;
    findingFingerprint: string;
    reviewRunId: string;
    outcome: string;
    severity?: string;
    category?: string;
    title?: string;
    path?: string;
    line?: number;
    bodyHash?: string;
  }): ExemplarRecord;
  updateExemplarOutcome(input: {
    repoId: string;
    findingFingerprint: string;
    outcome: string;
    feedbackActor?: string;
  }): ExemplarRecord | null;

  // --- Dual-read fallback (Task 3) ---
  getGovernedMemoriesWithFallback(repoId: string, installationId: number): GovernedMemory[];

  // --- Security finding state methods ---
  upsertSecurityFindingState(input: {
    repoId: string;
    findingType: SecurityFindingType;
    findingFingerprint: string;
    suppressionState: SecuritySuppressionState;
    reason: string;
    actor?: string;
    expiresAt?: string;
  }): SecurityFindingStateRecord;
  getSecurityFindingState(
    repoId: string,
    findingType: SecurityFindingType,
    findingFingerprint: string,
  ): SecurityFindingStateRecord | null;
  getActiveSecurityStates(
    repoId: string,
    findingType: SecurityFindingType,
  ): SecurityFindingStateRecord[];
  bulkCheckSecurityStates(
    repoId: string,
    findingType: SecurityFindingType,
    fingerprints: readonly string[],
  ): Map<string, SecurityFindingStateRecord>;

  // --- Repo memory embedding cache methods ---
  upsertRepoMemoryEmbedding(input: {
    repository: string;
    headSha: string;
    sourcePath: string;
    contentHash: string;
    embeddingJson: string;
  }): RepoMemoryEmbeddingRecord;
  findRepoMemoryEmbedding(input: {
    repository: string;
    headSha: string;
    sourcePath: string;
  }): RepoMemoryEmbeddingRecord | null;

  // --- Co-change tracking methods ---
  recordRepoFileCoChangeSnapshot(input: {
    repository: string;
    paths: readonly string[];
    eventKey?: string;
  }): void;
  listRepoFileCoChangeScores(input: {
    repository: string;
    paths: readonly string[];
  }): RepoFileCoChangeScore[];

  // --- Tracked finding methods (Dedup Task 4) ---
  insertTrackedFinding(input: {
    repoId: string;
    identityComposite: string;
    firstSeenRunId: string;
    lastSeenRunId: string;
    currentState?: TrackedFindingState;
  }): TrackedFindingRecord;
  getTrackedFinding(repoId: string, identityComposite: string): TrackedFindingRecord | null;
  updateTrackedFinding(
    id: string,
    update: { lastSeenRunId: string; currentState?: TrackedFindingState },
  ): void;
  insertObservation(input: {
    trackedFindingId: string;
    runId: string;
    fingerprint?: string;
    identityJson?: string;
    outcome?: string;
  }): FindingObservationRecord;
  getObservationsByRun(runId: string): FindingObservationRecord[];
  insertWorkUnit(input: {
    repoId: string;
    prNumber: number;
    triggerSource?: string;
    workUnitKey: string;
    runId?: string;
    status?: WorkUnitStatus;
  }): { created: boolean; record: ReviewWorkUnitRecord };
  getWorkUnit(workUnitKey: string): ReviewWorkUnitRecord | null;
  updateWorkUnit(workUnitKey: string, update: { runId?: string; status?: WorkUnitStatus }): void;
  getLastReviewedHead(repoId: string, prNumber: number): string | null;
  updateReviewRunProvenance(
    reviewRunId: string,
    input: {
      baseHeadSha?: string;
      diffMode?: DiffMode;
      diffFallbackReason?: DiffFallbackReason;
      workUnitKey?: string;
    },
  ): void;

  // --- Promotion workflow methods (Task 10) ---
  promoteMemory(memoryId: string, actor: string, reason: string): GovernedMemoryRecord;
  revokeMemory(memoryId: string, actor: string, reason: string): GovernedMemoryRecord;
  getApprovedMemories(repoId: string): GovernedMemoryRecord[];

  // --- Publication projection methods (Dedup Task 8) ---
  insertProjection(input: {
    trackedFindingId: string;
    reviewRunId: string;
    commentId?: string;
    commentType: ProjectionCommentType;
    projectionKey: string;
    status?: ProjectionStatus;
  }): PublicationProjectionRecord;
  getActiveProjection(trackedFindingId: string): PublicationProjectionRecord | null;
  getProjectionsByRun(reviewRunId: string): PublicationProjectionRecord[];
  supersedeProjection(projectionId: string): void;
  getTrackedFindingsByRepo(repoId: string): TrackedFindingRecord[];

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

  // --- Governed memory prepared statements ---
  const insertMemoryStmt = db.prepare(`
    INSERT INTO review_learning_memories (
      id, repo_id, kind, lifecycle_state, evidence_strength,
      content, scope, evidence_counts_json, created_at, updated_at, expires_at
    ) VALUES (
      @id, @repoId, @kind, @lifecycleState, @evidenceStrength,
      @content, @scope, @evidenceCountsJson, @createdAt, @updatedAt, @expiresAt
    )
  `);
  const selectMemoriesByRepoStmt = db.prepare(`
    SELECT * FROM review_learning_memories
    WHERE repo_id = @repoId
    ORDER BY updated_at DESC
  `);
  const selectMemoryByIdStmt = db.prepare(`
    SELECT * FROM review_learning_memories WHERE id = ?
  `);
  const updateMemoryStateStmt = db.prepare(`
    UPDATE review_learning_memories
    SET lifecycle_state = @lifecycleState,
        evidence_counts_json = @evidenceCountsJson,
        updated_at = @updatedAt
    WHERE id = @memoryId
  `);
  const updateMemoryEvidenceStmt = db.prepare(`
    UPDATE review_learning_memories
    SET lifecycle_state = @lifecycleState,
        evidence_strength = @evidenceStrength,
        evidence_counts_json = @evidenceCountsJson,
        updated_at = @updatedAt
    WHERE id = @memoryId
  `);
  const insertSuppressionStmt = db.prepare(`
    INSERT INTO review_suppressions (
      id, repo_id, memory_id, reason, actor, scope, status, created_at, expires_at,
      fingerprint, path_pattern, category, title
    ) VALUES (
      @id, @repoId, @memoryId, @reason, @actor, @scope, @status, @createdAt, @expiresAt,
      @fingerprint, @pathPattern, @category, @title
    )
  `);
  const selectActiveSuppressionsStmt = db.prepare(`
    SELECT * FROM review_suppressions
    WHERE repo_id = @repoId AND status = 'active'
    ORDER BY created_at DESC
  `);
  const selectSuppressionByIdStmt = db.prepare(`
    SELECT * FROM review_suppressions WHERE id = ?
  `);
  const insertExemplarStmt = db.prepare(`
    INSERT INTO review_memory_exemplars (
      id, repo_id, memory_id, finding_fingerprint, outcome, review_run_id, created_at
    ) VALUES (
      @id, @repoId, @memoryId, @findingFingerprint, @outcome, @reviewRunId, @createdAt
    )
  `);
  const selectExemplarsByRepoStmt = db.prepare(`
    SELECT * FROM review_memory_exemplars
    WHERE repo_id = @repoId
    ORDER BY created_at DESC
  `);
  const selectExemplarByIdStmt = db.prepare(`
    SELECT * FROM review_memory_exemplars WHERE id = ?
  `);

  // --- Exemplar upsert/update prepared statements (Task 8) ---
  const selectExemplarByFingerprintAndRunStmt = db.prepare(`
    SELECT * FROM review_memory_exemplars
    WHERE repo_id = @repoId AND finding_fingerprint = @findingFingerprint AND review_run_id = @reviewRunId
    LIMIT 1
  `);
  const updateExemplarFieldsStmt = db.prepare(`
    UPDATE review_memory_exemplars
    SET outcome = @outcome,
        severity = COALESCE(@severity, severity),
        category = COALESCE(@category, category),
        title = COALESCE(@title, title),
        path = COALESCE(@path, path),
        line = COALESCE(@line, line),
        body_hash = COALESCE(@bodyHash, body_hash),
        updated_at = @updatedAt
    WHERE id = @id
  `);
  const insertExemplarFullStmt = db.prepare(`
    INSERT INTO review_memory_exemplars (
      id, repo_id, memory_id, finding_fingerprint, outcome, review_run_id,
      severity, category, title, path, line, body_hash, created_at, updated_at
    ) VALUES (
      @id, @repoId, @memoryId, @findingFingerprint, @outcome, @reviewRunId,
      @severity, @category, @title, @path, @line, @bodyHash, @createdAt, @updatedAt
    )
  `);
  const selectExemplarsByFingerprintStmt = db.prepare(`
    SELECT * FROM review_memory_exemplars
    WHERE repo_id = @repoId AND finding_fingerprint = @findingFingerprint
    ORDER BY created_at DESC
    LIMIT 1
  `);
  const updateExemplarOutcomeStmt = db.prepare(`
    UPDATE review_memory_exemplars
    SET outcome = @outcome,
        feedback_actor = @feedbackActor,
        updated_at = @updatedAt
    WHERE id = @id
  `);

  // --- Security finding state prepared statements ---
  const upsertSecurityFindingStateStmt = db.prepare(`
    INSERT INTO security_finding_states (
      id, repo_id, finding_type, finding_fingerprint, suppression_state,
      reason, actor, created_at, updated_at, expires_at
    ) VALUES (
      @id, @repoId, @findingType, @findingFingerprint, @suppressionState,
      @reason, @actor, @createdAt, @updatedAt, @expiresAt
    )
    ON CONFLICT(repo_id, finding_type, finding_fingerprint) DO UPDATE SET
      suppression_state = excluded.suppression_state,
      reason = excluded.reason,
      actor = excluded.actor,
      updated_at = excluded.updated_at,
      expires_at = excluded.expires_at
  `);
  const selectSecurityFindingStateStmt = db.prepare(`
    SELECT * FROM security_finding_states
    WHERE repo_id = @repoId AND finding_type = @findingType AND finding_fingerprint = @findingFingerprint
    LIMIT 1
  `);
  const selectActiveSecurityStatesStmt = db.prepare(`
    SELECT * FROM security_finding_states
    WHERE repo_id = @repoId
      AND finding_type = @findingType
      AND (expires_at IS NULL OR expires_at > @now)
    ORDER BY updated_at DESC
  `);

  function mapSecurityFindingStateRow(row: Record<string, unknown>): SecurityFindingStateRecord {
    const base = {
      id: String(row.id),
      repoId: String(row.repo_id),
      findingType: String(row.finding_type) as SecurityFindingType,
      findingFingerprint: String(row.finding_fingerprint),
      suppressionState: String(row.suppression_state) as SecuritySuppressionState,
      reason: String(row.reason),
      actor: String(row.actor),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
    if (row.expires_at != null) {
      return { ...base, expiresAt: String(row.expires_at) };
    }
    return base;
  }

  // --- Repo memory embedding prepared statements ---
  const upsertRepoMemoryEmbeddingStmt = db.prepare(`
    INSERT INTO repo_memory_embeddings (
      repository, head_sha, source_path, content_hash, embedding_json, created_at, updated_at
    ) VALUES (
      @repository, @headSha, @sourcePath, @contentHash, @embeddingJson, @createdAt, @updatedAt
    )
    ON CONFLICT(repository, head_sha, source_path) DO UPDATE SET
      content_hash = excluded.content_hash,
      embedding_json = excluded.embedding_json,
      updated_at = excluded.updated_at
  `);
  const selectRepoMemoryEmbeddingStmt = db.prepare(`
    SELECT * FROM repo_memory_embeddings
    WHERE repository = @repository AND head_sha = @headSha AND source_path = @sourcePath
    LIMIT 1
  `);

  function mapRepoMemoryEmbeddingRow(row: Record<string, unknown>): RepoMemoryEmbeddingRecord {
    return {
      repository: String(row.repository),
      headSha: String(row.head_sha),
      sourcePath: String(row.source_path),
      contentHash: String(row.content_hash),
      embeddingJson: String(row.embedding_json),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // --- Co-change tracking prepared statements ---
  const upsertCoChangeStmt = db.prepare(`
    INSERT INTO repo_file_cochange (repository, source_path, target_path, score, updated_at)
    VALUES (@repository, @sourcePath, @targetPath, 1, @updatedAt)
    ON CONFLICT(repository, source_path, target_path) DO UPDATE SET
      score = repo_file_cochange.score + 1,
      updated_at = excluded.updated_at
  `);
  const selectCoChangeScoresStmt = db.prepare(`
    SELECT target_path AS path, score
    FROM repo_file_cochange
    WHERE repository = @repository AND source_path = @sourcePath
    ORDER BY score DESC, target_path ASC
  `);
  // Track event keys to prevent duplicate co-change recordings
  const coChangeSeenKeys = new Set<string>();

  // --- Tracked findings prepared statements (Dedup Task 4) ---
  const insertTrackedFindingStmt = db.prepare(`
    INSERT INTO tracked_findings (
      id, repo_id, identity_composite, first_seen_run_id, last_seen_run_id,
      current_state, created_at, updated_at
    ) VALUES (
      @id, @repoId, @identityComposite, @firstSeenRunId, @lastSeenRunId,
      @currentState, @createdAt, @updatedAt
    )
  `);
  const selectTrackedFindingByCompositeStmt = db.prepare(`
    SELECT * FROM tracked_findings
    WHERE repo_id = @repoId AND identity_composite = @identityComposite
    LIMIT 1
  `);
  const selectTrackedFindingByIdStmt = db.prepare(`
    SELECT * FROM tracked_findings WHERE id = ?
  `);
  const updateTrackedFindingStmt = db.prepare(`
    UPDATE tracked_findings
    SET last_seen_run_id = @lastSeenRunId,
        current_state = @currentState,
        updated_at = @updatedAt
    WHERE id = @id
  `);

  // --- Finding observations prepared statements ---
  const insertObservationStmt = db.prepare(`
    INSERT INTO finding_observations (
      id, tracked_finding_id, run_id, fingerprint, identity_json, outcome, observed_at
    ) VALUES (
      @id, @trackedFindingId, @runId, @fingerprint, @identityJson, @outcome, @observedAt
    )
  `);
  const selectObservationByIdStmt = db.prepare(`
    SELECT * FROM finding_observations WHERE id = ?
  `);
  const selectObservationsByRunStmt = db.prepare(`
    SELECT * FROM finding_observations
    WHERE run_id = @runId
    ORDER BY observed_at ASC
  `);

  // --- Work units prepared statements ---
  const insertWorkUnitStmt = db.prepare(`
    INSERT INTO review_work_units (
      id, repo_id, pr_number, trigger_source, work_unit_key, run_id, status, created_at
    ) VALUES (
      @id, @repoId, @prNumber, @triggerSource, @workUnitKey, @runId, @status, @createdAt
    )
  `);
  const selectWorkUnitByKeyStmt = db.prepare(`
    SELECT * FROM review_work_units WHERE work_unit_key = ?
  `);
  const updateWorkUnitStmt = db.prepare(`
    UPDATE review_work_units
    SET run_id = COALESCE(@runId, run_id),
        status = COALESCE(@status, status)
    WHERE work_unit_key = @workUnitKey
  `);

  // --- Last reviewed head lookup ---
  const selectLastReviewedHeadStmt = db.prepare(`
    SELECT head_sha FROM review_runs
    WHERE repository = @repository
      AND pull_request_number = @prNumber
      AND status = 'completed'
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  `);

  // --- Review run provenance update ---
  const updateReviewRunProvenanceStmt = db.prepare(`
    UPDATE review_runs
    SET base_head_sha = COALESCE(@baseHeadSha, base_head_sha),
        diff_mode = COALESCE(@diffMode, diff_mode),
        diff_fallback_reason = COALESCE(@diffFallbackReason, diff_fallback_reason),
        work_unit_key = COALESCE(@workUnitKey, work_unit_key),
        updated_at = @updatedAt
    WHERE id = @reviewRunId
  `);

  // --- Promotion workflow prepared statements (Task 10) ---
  const promoteMemoryStmt = db.prepare(`
    UPDATE review_learning_memories
    SET lifecycle_state = 'approved', updated_at = @updatedAt
    WHERE id = @memoryId AND lifecycle_state IN ('provisional', 'confirmed')
  `);
  const revokeMemoryStmt = db.prepare(`
    UPDATE review_learning_memories
    SET lifecycle_state = 'revoked', updated_at = @updatedAt
    WHERE id = @memoryId
  `);
  const selectApprovedMemoriesStmt = db.prepare(`
    SELECT * FROM review_learning_memories
    WHERE repo_id = @repoId AND lifecycle_state = 'approved'
    ORDER BY updated_at DESC
  `);

  // --- Publication projections prepared statements (Dedup Task 8) ---
  const insertProjectionStmt = db.prepare(`
    INSERT INTO publication_projections (
      id, tracked_finding_id, review_run_id, comment_id, comment_type,
      projection_key, status, created_at, updated_at
    ) VALUES (
      @id, @trackedFindingId, @reviewRunId, @commentId, @commentType,
      @projectionKey, @status, @createdAt, @updatedAt
    )
  `);
  const selectProjectionByIdStmt = db.prepare(`
    SELECT * FROM publication_projections WHERE id = ?
  `);
  const selectActiveProjectionByFindingStmt = db.prepare(`
    SELECT * FROM publication_projections
    WHERE tracked_finding_id = @trackedFindingId AND status = 'active'
    ORDER BY created_at DESC
    LIMIT 1
  `);
  const selectProjectionsByRunStmt = db.prepare(`
    SELECT * FROM publication_projections
    WHERE review_run_id = @reviewRunId
    ORDER BY created_at ASC
  `);
  const supersedeProjectionStmt = db.prepare(`
    UPDATE publication_projections
    SET status = 'superseded', updated_at = @updatedAt
    WHERE id = @projectionId
  `);
  const selectTrackedFindingsByRepoStmt = db.prepare(`
    SELECT * FROM tracked_findings
    WHERE repo_id = @repoId
    ORDER BY updated_at DESC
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

    // --- Governed memory methods ---

    insertMemory(input) {
      const timestamp = now().toISOString();
      const id = input.id ?? `mem_${randomUUID()}`;
      const evidenceCounts = input.evidenceCounts ?? { strong: 0, medium: 0, weak: 0 };

      insertMemoryStmt.run({
        id,
        repoId: input.repoId,
        kind: input.kind,
        lifecycleState: input.lifecycleState ?? 'provisional',
        evidenceStrength: input.evidenceStrength ?? 'weak',
        content: input.content,
        scope: input.scope ?? 'repo',
        evidenceCountsJson: JSON.stringify(evidenceCounts),
        createdAt: timestamp,
        updatedAt: timestamp,
        expiresAt: input.expiresAt ?? null,
      });

      return rowToGovernedMemory(selectMemoryByIdStmt.get(id));
    },

    getMemoriesByRepo(repoId) {
      return selectMemoriesByRepoStmt.all({ repoId }).map(rowToGovernedMemory);
    },

    updateMemoryState(memoryId, state, evidenceCounts) {
      const existing = selectMemoryByIdStmt.get(memoryId) as Record<string, unknown> | undefined;
      const currentCounts = existing?.evidence_counts_json
        ? (JSON.parse(String(existing.evidence_counts_json)) as EvidenceCounts)
        : { strong: 0, medium: 0, weak: 0 };

      updateMemoryStateStmt.run({
        memoryId,
        lifecycleState: state,
        evidenceCountsJson: JSON.stringify(evidenceCounts ?? currentCounts),
        updatedAt: now().toISOString(),
      });
    },

    updateMemoryEvidence(memoryId, update) {
      updateMemoryEvidenceStmt.run({
        memoryId,
        lifecycleState: update.lifecycleState,
        evidenceStrength: update.evidenceStrength,
        evidenceCountsJson: JSON.stringify(update.evidenceCounts),
        updatedAt: now().toISOString(),
      });
    },

    insertSuppression(input) {
      const timestamp = now().toISOString();
      const id = input.id ?? `sup_${randomUUID()}`;

      insertSuppressionStmt.run({
        id,
        repoId: input.repoId,
        memoryId: input.memoryId ?? null,
        reason: input.reason,
        actor: input.actor ?? 'system',
        scope: input.scope ?? 'finding',
        status: input.status ?? 'active',
        createdAt: timestamp,
        expiresAt: input.expiresAt ?? null,
        fingerprint: input.fingerprint ?? null,
        pathPattern: input.pathPattern ?? null,
        category: input.category ?? null,
        title: input.title ?? null,
      });

      return rowToSuppression(selectSuppressionByIdStmt.get(id));
    },

    getActiveSuppressions(repoId) {
      return selectActiveSuppressionsStmt.all({ repoId }).map(rowToSuppression);
    },

    insertExemplar(input) {
      const timestamp = now().toISOString();
      const id = input.id ?? `ex_${randomUUID()}`;

      insertExemplarStmt.run({
        id,
        repoId: input.repoId,
        memoryId: input.memoryId ?? null,
        findingFingerprint: input.findingFingerprint ?? null,
        outcome: input.outcome,
        reviewRunId: input.reviewRunId ?? null,
        createdAt: timestamp,
      });

      return rowToExemplar(selectExemplarByIdStmt.get(id));
    },

    getExemplarsByRepo(repoId) {
      return selectExemplarsByRepoStmt.all({ repoId }).map(rowToExemplar);
    },

    // --- Exemplar upsert/update (Task 8) ---

    upsertExemplar(input) {
      const timestamp = now().toISOString();

      // Check for existing exemplar with same fingerprint + run_id
      const existing = selectExemplarByFingerprintAndRunStmt.get({
        repoId: input.repoId,
        findingFingerprint: input.findingFingerprint,
        reviewRunId: input.reviewRunId,
      }) as Record<string, unknown> | undefined;

      if (existing) {
        // Update existing exemplar
        updateExemplarFieldsStmt.run({
          id: String(existing.id),
          outcome: input.outcome,
          severity: input.severity ?? null,
          category: input.category ?? null,
          title: input.title ?? null,
          path: input.path ?? null,
          line: input.line ?? null,
          bodyHash: input.bodyHash ?? null,
          updatedAt: timestamp,
        });
        return rowToExemplar(selectExemplarByIdStmt.get(String(existing.id)));
      }

      // Insert new exemplar
      const id = `ex_${randomUUID()}`;
      insertExemplarFullStmt.run({
        id,
        repoId: input.repoId,
        memoryId: null,
        findingFingerprint: input.findingFingerprint,
        outcome: input.outcome,
        reviewRunId: input.reviewRunId,
        severity: input.severity ?? null,
        category: input.category ?? null,
        title: input.title ?? null,
        path: input.path ?? null,
        line: input.line ?? null,
        bodyHash: input.bodyHash ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      return rowToExemplar(selectExemplarByIdStmt.get(id));
    },

    updateExemplarOutcome(input) {
      const existing = selectExemplarsByFingerprintStmt.get({
        repoId: input.repoId,
        findingFingerprint: input.findingFingerprint,
      }) as Record<string, unknown> | undefined;

      if (!existing) {
        return null;
      }

      const timestamp = now().toISOString();
      updateExemplarOutcomeStmt.run({
        id: String(existing.id),
        outcome: input.outcome,
        feedbackActor: input.feedbackActor ?? null,
        updatedAt: timestamp,
      });

      return rowToExemplar(selectExemplarByIdStmt.get(String(existing.id)));
    },

    // --- Dual-read fallback (Task 3) ---

    getGovernedMemoriesWithFallback(repoId, installationId) {
      // Try new governed memory table first
      const newMemories = selectMemoriesByRepoStmt.all({ repoId }).map(rowToGovernedMemory);
      if (newMemories.length > 0) {
        return newMemories;
      }

      // Fallback: map repo_gotchas to GovernedMemory-compatible records
      const gotchaRows = selectActiveGotchasStmt.all({
        installationId,
        repo: repoId,
        now: now().toISOString(),
      });
      return gotchaRows.map(mapRepoGotcha).map(mapGotchaToGovernedMemory);
    },

    // --- Security finding state methods ---

    upsertSecurityFindingState(input) {
      const timestamp = now().toISOString();
      const id = `sfs_${randomUUID()}`;

      upsertSecurityFindingStateStmt.run({
        id,
        repoId: input.repoId,
        findingType: input.findingType,
        findingFingerprint: input.findingFingerprint,
        suppressionState: input.suppressionState,
        reason: input.reason,
        actor: input.actor ?? 'system',
        createdAt: timestamp,
        updatedAt: timestamp,
        expiresAt: input.expiresAt ?? null,
      });

      const row = selectSecurityFindingStateStmt.get({
        repoId: input.repoId,
        findingType: input.findingType,
        findingFingerprint: input.findingFingerprint,
      }) as Record<string, unknown>;

      return mapSecurityFindingStateRow(row);
    },

    getSecurityFindingState(repoId, findingType, findingFingerprint) {
      const row = selectSecurityFindingStateStmt.get({
        repoId,
        findingType,
        findingFingerprint,
      }) as Record<string, unknown> | undefined;
      return row ? mapSecurityFindingStateRow(row) : null;
    },

    getActiveSecurityStates(repoId, findingType) {
      const rows = selectActiveSecurityStatesStmt.all({
        repoId,
        findingType,
        now: now().toISOString(),
      }) as Record<string, unknown>[];
      return rows.map(mapSecurityFindingStateRow);
    },

    bulkCheckSecurityStates(repoId, findingType, fingerprints) {
      const result = new Map<string, SecurityFindingStateRecord>();
      for (const fp of fingerprints) {
        const row = selectSecurityFindingStateStmt.get({
          repoId,
          findingType,
          findingFingerprint: fp,
        }) as Record<string, unknown> | undefined;
        if (row) {
          result.set(fp, mapSecurityFindingStateRow(row));
        }
      }
      return result;
    },

    // --- Repo memory embedding cache methods ---

    upsertRepoMemoryEmbedding(input) {
      const timestamp = now().toISOString();
      upsertRepoMemoryEmbeddingStmt.run({
        repository: input.repository,
        headSha: input.headSha,
        sourcePath: input.sourcePath,
        contentHash: input.contentHash,
        embeddingJson: input.embeddingJson,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      const row = selectRepoMemoryEmbeddingStmt.get({
        repository: input.repository,
        headSha: input.headSha,
        sourcePath: input.sourcePath,
      }) as Record<string, unknown>;

      return mapRepoMemoryEmbeddingRow(row);
    },

    findRepoMemoryEmbedding(input) {
      const row = selectRepoMemoryEmbeddingStmt.get({
        repository: input.repository,
        headSha: input.headSha,
        sourcePath: input.sourcePath,
      }) as Record<string, unknown> | undefined;
      return row ? mapRepoMemoryEmbeddingRow(row) : null;
    },

    // --- Co-change tracking methods ---

    recordRepoFileCoChangeSnapshot(input) {
      if (input.eventKey) {
        if (coChangeSeenKeys.has(input.eventKey)) return;
        coChangeSeenKeys.add(input.eventKey);
      }

      const timestamp = now().toISOString();
      const paths = input.paths;
      for (let i = 0; i < paths.length; i++) {
        for (let j = i + 1; j < paths.length; j++) {
          const a = paths[i]!;
          const b = paths[j]!;
          upsertCoChangeStmt.run({
            repository: input.repository,
            sourcePath: a,
            targetPath: b,
            updatedAt: timestamp,
          });
          upsertCoChangeStmt.run({
            repository: input.repository,
            sourcePath: b,
            targetPath: a,
            updatedAt: timestamp,
          });
        }
      }
    },

    listRepoFileCoChangeScores(input) {
      const scoreMap = new Map<string, number>();
      const pathSet = new Set(input.paths);

      for (const sourcePath of input.paths) {
        const rows = selectCoChangeScoresStmt.all({
          repository: input.repository,
          sourcePath,
        }) as Array<{ path: string; score: number }>;

        for (const row of rows) {
          if (!pathSet.has(row.path)) {
            scoreMap.set(row.path, (scoreMap.get(row.path) ?? 0) + row.score);
          }
        }
      }

      return [...scoreMap.entries()]
        .map(([path, score]) => ({ path, score }))
        .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    },

    // --- Promotion workflow methods (Task 10) ---

    promoteMemory(memoryId, _actor, _reason) {
      promoteMemoryStmt.run({
        memoryId,
        updatedAt: now().toISOString(),
      });
      return rowToGovernedMemory(selectMemoryByIdStmt.get(memoryId));
    },

    revokeMemory(memoryId, _actor, _reason) {
      revokeMemoryStmt.run({
        memoryId,
        updatedAt: now().toISOString(),
      });
      return rowToGovernedMemory(selectMemoryByIdStmt.get(memoryId));
    },

    getApprovedMemories(repoId) {
      return selectApprovedMemoriesStmt.all({ repoId }).map(rowToGovernedMemory);
    },

    close() {
      db.close();
    },

    // --- Tracked finding methods (Dedup Task 4) ---

    insertTrackedFinding(input) {
      const timestamp = now().toISOString();
      const id = `tf_${randomUUID()}`;

      insertTrackedFindingStmt.run({
        id,
        repoId: input.repoId,
        identityComposite: input.identityComposite,
        firstSeenRunId: input.firstSeenRunId,
        lastSeenRunId: input.lastSeenRunId,
        currentState: input.currentState ?? 'active',
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      return mapTrackedFindingRow(selectTrackedFindingByIdStmt.get(id) as Record<string, unknown>);
    },

    getTrackedFinding(repoId, identityComposite) {
      const row = selectTrackedFindingByCompositeStmt.get({
        repoId,
        identityComposite,
      }) as Record<string, unknown> | undefined;
      return row ? mapTrackedFindingRow(row) : null;
    },

    updateTrackedFinding(id, update) {
      const existing = selectTrackedFindingByIdStmt.get(id) as Record<string, unknown> | undefined;
      if (!existing) return;

      updateTrackedFindingStmt.run({
        id,
        lastSeenRunId: update.lastSeenRunId,
        currentState: update.currentState ?? String(existing.current_state),
        updatedAt: now().toISOString(),
      });
    },

    insertObservation(input) {
      const id = `obs_${randomUUID()}`;
      const timestamp = now().toISOString();

      insertObservationStmt.run({
        id,
        trackedFindingId: input.trackedFindingId,
        runId: input.runId,
        fingerprint: input.fingerprint ?? null,
        identityJson: input.identityJson ?? null,
        outcome: input.outcome ?? 'published',
        observedAt: timestamp,
      });

      return mapFindingObservationRow(selectObservationByIdStmt.get(id) as Record<string, unknown>);
    },

    getObservationsByRun(runId) {
      const rows = selectObservationsByRunStmt.all({ runId }) as Record<string, unknown>[];
      return rows.map(mapFindingObservationRow);
    },

    insertWorkUnit(input) {
      const timestamp = now().toISOString();
      const id = `wu_${randomUUID()}`;

      try {
        insertWorkUnitStmt.run({
          id,
          repoId: input.repoId,
          prNumber: input.prNumber,
          triggerSource: input.triggerSource ?? 'automatic',
          workUnitKey: input.workUnitKey,
          runId: input.runId ?? null,
          status: input.status ?? 'pending',
          createdAt: timestamp,
        });

        return {
          created: true,
          record: mapWorkUnitRow(
            selectWorkUnitByKeyStmt.get(input.workUnitKey) as Record<string, unknown>,
          ),
        };
      } catch (error) {
        if (isSqliteConstraintError(error)) {
          const existing = mapWorkUnitRow(
            selectWorkUnitByKeyStmt.get(input.workUnitKey) as Record<string, unknown>,
          );
          return { created: false, record: existing };
        }
        throw error;
      }
    },

    getWorkUnit(workUnitKey) {
      const row = selectWorkUnitByKeyStmt.get(workUnitKey) as Record<string, unknown> | undefined;
      return row ? mapWorkUnitRow(row) : null;
    },

    updateWorkUnit(workUnitKey, update) {
      updateWorkUnitStmt.run({
        workUnitKey,
        runId: update.runId ?? null,
        status: update.status ?? null,
      });
    },

    getLastReviewedHead(repoId, prNumber) {
      const row = selectLastReviewedHeadStmt.get({
        repository: repoId,
        prNumber,
      }) as Record<string, unknown> | undefined;
      return row ? String(row.head_sha) : null;
    },

    updateReviewRunProvenance(reviewRunId, input) {
      updateReviewRunProvenanceStmt.run({
        reviewRunId,
        baseHeadSha: input.baseHeadSha ?? null,
        diffMode: input.diffMode ?? null,
        diffFallbackReason: input.diffFallbackReason ?? null,
        workUnitKey: input.workUnitKey ?? null,
        updatedAt: now().toISOString(),
      });
    },

    // --- Publication projection methods (Dedup Task 8) ---

    insertProjection(input) {
      const timestamp = now().toISOString();
      const id = `proj_${randomUUID()}`;

      insertProjectionStmt.run({
        id,
        trackedFindingId: input.trackedFindingId,
        reviewRunId: input.reviewRunId,
        commentId: input.commentId ?? null,
        commentType: input.commentType,
        projectionKey: input.projectionKey,
        status: input.status ?? 'active',
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      return mapPublicationProjectionRow(
        selectProjectionByIdStmt.get(id) as Record<string, unknown>,
      );
    },

    getActiveProjection(trackedFindingId) {
      const row = selectActiveProjectionByFindingStmt.get({
        trackedFindingId,
      }) as Record<string, unknown> | undefined;
      return row ? mapPublicationProjectionRow(row) : null;
    },

    getProjectionsByRun(reviewRunId) {
      const rows = selectProjectionsByRunStmt.all({
        reviewRunId,
      }) as Record<string, unknown>[];
      return rows.map(mapPublicationProjectionRow);
    },

    supersedeProjection(projectionId) {
      supersedeProjectionStmt.run({
        projectionId,
        updatedAt: now().toISOString(),
      });
    },

    getTrackedFindingsByRepo(repoId) {
      const rows = selectTrackedFindingsByRepoStmt.all({
        repoId,
      }) as Record<string, unknown>[];
      return rows.map(mapTrackedFindingRow);
    },
  };
}
