import { createHash } from 'node:crypto';

import type {
  WebhookDeliveryRecord,
  ReviewRunRecord,
  ReviewPublicationRecord,
  ReviewFeedbackRecord,
  RepoIndexRecord,
  RepoGotchaRecord,
  ReviewRunPhase,
  ReviewRunStatus,
  RepoIndexStatus,
  GovernedMemoryRecord,
  SuppressionRecord,
  ExemplarRecord,
  TrackedFindingRecord,
  FindingObservationRecord,
  ReviewWorkUnitRecord,
  PublicationProjectionRecord,
} from './store.js';

import type { ReviewRequest, ReviewResult } from '../review/review-engine.js';
import type {
  GovernedMemory,
  EvidenceCounts,
  MemoryKind,
  MemoryLifecycleState,
  EvidenceStrength,
} from '../review/contracts.js';

export const MAX_REVIEW_FEEDBACK_PER_PULL_REQUEST = 5;

export function mapWebhookDelivery(row: unknown): WebhookDeliveryRecord {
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

export function mapReviewRun(row: unknown): ReviewRunRecord {
  const record = row as Record<string, unknown>;
  const reviewRequestJson =
    typeof record.review_request_json === 'string' ? record.review_request_json : null;
  const reviewResultJson =
    typeof record.review_result_json === 'string' ? record.review_result_json : null;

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
    ...(typeof record.last_error_code === 'string'
      ? { lastErrorCode: record.last_error_code }
      : {}),
    ...(typeof record.last_error_message === 'string'
      ? { lastErrorMessage: record.last_error_message }
      : {}),
    createdAt: String(record.created_at),
    updatedAt: String(record.updated_at),
  };
}

export function mapReviewPublication(row: unknown): ReviewPublicationRecord {
  const record = row as Record<string, unknown>;
  const inlineCommentIdsJson =
    typeof record.inline_comment_ids_json === 'string' ? record.inline_comment_ids_json : null;

  return {
    reviewRunId: String(record.review_run_id),
    ...(typeof record.check_run_id === 'string' ? { checkRunId: record.check_run_id } : {}),
    ...(typeof record.summary_comment_id === 'string'
      ? { summaryCommentId: record.summary_comment_id }
      : {}),
    ...(inlineCommentIdsJson
      ? { inlineCommentIds: JSON.parse(inlineCommentIdsJson) as string[] }
      : {}),
    ...(typeof record.inline_error_code === 'string'
      ? { inlineErrorCode: record.inline_error_code }
      : {}),
    ...(typeof record.superseded_by_run_id === 'string'
      ? { supersededByRunId: record.superseded_by_run_id }
      : {}),
    createdAt: String(record.created_at),
    updatedAt: String(record.updated_at),
  };
}

export function mapReviewFeedback(row: unknown): ReviewFeedbackRecord {
  const record = row as Record<string, unknown>;

  return {
    category: record.category as ReviewFeedbackRecord['category'],
    repository: String(record.repository),
    pullRequestNumber: Number(record.pull_request_number),
    reason: String(record.reason),
    ...(typeof record.finding_path === 'string' ? { findingPath: record.finding_path } : {}),
    ...(typeof record.finding_line === 'number' ? { findingLine: record.finding_line } : {}),
    ...(typeof record.finding_fingerprint === 'string'
      ? { findingFingerprint: record.finding_fingerprint }
      : {}),
    createdAt: String(record.created_at),
  };
}

export function mapRepoIndex(row: unknown): RepoIndexRecord {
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

export function isSqliteConstraintError(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

export function createFindingFingerprint(
  path: string | undefined,
  line: number | undefined,
): string | null {
  if (!path || typeof line !== 'number') {
    return null;
  }

  return createHash('sha256').update(`${path}:${line}`).digest('hex');
}

export function mapRepoGotcha(row: unknown): RepoGotchaRecord {
  const record = row as Record<string, unknown>;

  return {
    id: Number(record.id),
    installationId: Number(record.installation_id),
    repo: String(record.repo),
    patternType: record.pattern_type as RepoGotchaRecord['patternType'],
    category: String(record.category),
    title: String(record.title),
    description: String(record.description),
    ...(typeof record.file_pattern === 'string' ? { filePattern: record.file_pattern } : {}),
    evidenceCount: Number(record.evidence_count),
    firstSeen: String(record.first_seen),
    lastSeen: String(record.last_seen),
    expiresAt: String(record.expires_at),
    confidence: record.confidence != null ? Number(record.confidence) : 1.0,
    ...(typeof record.last_reinforced_at === 'string'
      ? { lastReinforcedAt: record.last_reinforced_at }
      : {}),
    reinforcementCount: record.reinforcement_count != null ? Number(record.reinforcement_count) : 1,
  };
}

// ---------------------------------------------------------------------------
// Governed memory mappers
// ---------------------------------------------------------------------------

export function rowToGovernedMemory(row: unknown): GovernedMemoryRecord {
  const record = row as Record<string, unknown>;
  const evidenceCountsJson =
    typeof record.evidence_counts_json === 'string' ? record.evidence_counts_json : null;
  const evidenceCounts: EvidenceCounts = evidenceCountsJson
    ? (JSON.parse(evidenceCountsJson) as EvidenceCounts)
    : { strong: 0, medium: 0, weak: 0 };

  return {
    id: String(record.id),
    repoId: String(record.repo_id),
    kind: record.kind as MemoryKind,
    lifecycleState: record.lifecycle_state as MemoryLifecycleState,
    evidenceStrength: record.evidence_strength as EvidenceStrength,
    content: String(record.content),
    scope: record.scope as GovernedMemory['scope'],
    evidenceCounts,
    createdAt: String(record.created_at),
    updatedAt: String(record.updated_at),
    ...(typeof record.expires_at === 'string' ? { expiresAt: record.expires_at } : {}),
  };
}

export function governedMemoryToRow(memory: GovernedMemoryRecord): Record<string, unknown> {
  return {
    id: memory.id,
    repo_id: memory.repoId,
    kind: memory.kind,
    lifecycle_state: memory.lifecycleState,
    evidence_strength: memory.evidenceStrength,
    content: memory.content,
    scope: memory.scope,
    evidence_counts_json: JSON.stringify(memory.evidenceCounts),
    created_at: memory.createdAt,
    updated_at: memory.updatedAt,
    expires_at: memory.expiresAt ?? null,
  };
}

export function rowToSuppression(row: unknown): SuppressionRecord {
  const record = row as Record<string, unknown>;

  return {
    id: String(record.id),
    repoId: String(record.repo_id),
    ...(typeof record.memory_id === 'string' ? { memoryId: record.memory_id } : {}),
    reason: String(record.reason),
    actor: String(record.actor),
    scope: record.scope as SuppressionRecord['scope'],
    status: record.status as SuppressionRecord['status'],
    createdAt: String(record.created_at),
    ...(typeof record.expires_at === 'string' ? { expiresAt: record.expires_at } : {}),
    ...(typeof record.fingerprint === 'string' ? { fingerprint: record.fingerprint } : {}),
    ...(typeof record.path_pattern === 'string' ? { pathPattern: record.path_pattern } : {}),
    ...(typeof record.category === 'string' ? { category: record.category } : {}),
    ...(typeof record.title === 'string' ? { title: record.title } : {}),
  };
}

export function rowToExemplar(row: unknown): ExemplarRecord {
  const record = row as Record<string, unknown>;

  return {
    id: String(record.id),
    repoId: String(record.repo_id),
    ...(typeof record.memory_id === 'string' ? { memoryId: record.memory_id } : {}),
    ...(typeof record.finding_fingerprint === 'string'
      ? { findingFingerprint: record.finding_fingerprint }
      : {}),
    outcome: String(record.outcome),
    ...(typeof record.review_run_id === 'string' ? { reviewRunId: record.review_run_id } : {}),
    ...(typeof record.severity === 'string' ? { severity: record.severity } : {}),
    ...(typeof record.category === 'string' ? { category: record.category } : {}),
    ...(typeof record.title === 'string' ? { title: record.title } : {}),
    ...(typeof record.path === 'string' ? { path: record.path } : {}),
    ...(typeof record.line === 'number' ? { line: record.line } : {}),
    ...(typeof record.body_hash === 'string' ? { bodyHash: record.body_hash } : {}),
    ...(typeof record.feedback_actor === 'string' ? { feedbackActor: record.feedback_actor } : {}),
    createdAt: String(record.created_at),
    ...(typeof record.updated_at === 'string' ? { updatedAt: record.updated_at } : {}),
  };
}

/**
 * Map a repo_gotchas row into a GovernedMemory-compatible record
 * for dual-read fallback (Task 3).
 */
export function mapGotchaToGovernedMemory(gotcha: RepoGotchaRecord): GovernedMemory {
  // Infer evidence strength from gotcha confidence and evidence count
  let evidenceStrength: EvidenceStrength = 'weak';
  if (gotcha.confidence >= 0.8 && gotcha.evidenceCount >= 3) {
    evidenceStrength = 'strong';
  } else if (gotcha.confidence >= 0.5 || gotcha.evidenceCount >= 2) {
    evidenceStrength = 'medium';
  }

  const evidenceCounts: EvidenceCounts = {
    strong: evidenceStrength === 'strong' ? gotcha.evidenceCount : 0,
    medium: evidenceStrength === 'medium' ? gotcha.evidenceCount : 0,
    weak: evidenceStrength === 'weak' ? gotcha.evidenceCount : 0,
  };

  return {
    id: `gotcha-${gotcha.id}`,
    kind: 'learned_preference',
    lifecycleState: 'confirmed',
    evidenceStrength,
    content: `${gotcha.title}: ${gotcha.description}`,
    scope: 'repo',
    createdAt: gotcha.firstSeen,
    updatedAt: gotcha.lastSeen,
    expiresAt: gotcha.expiresAt,
    evidenceCounts,
  };
}

// ---------------------------------------------------------------------------
// Tracked finding / observation / work unit mappers (Dedup Task 4)
// ---------------------------------------------------------------------------

export function mapTrackedFindingRow(row: Record<string, unknown>): TrackedFindingRecord {
  return {
    id: String(row.id),
    repoId: String(row.repo_id),
    identityComposite: String(row.identity_composite),
    firstSeenRunId: String(row.first_seen_run_id),
    lastSeenRunId: String(row.last_seen_run_id),
    currentState: String(row.current_state) as TrackedFindingRecord['currentState'],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapFindingObservationRow(row: Record<string, unknown>): FindingObservationRecord {
  return {
    id: String(row.id),
    trackedFindingId: String(row.tracked_finding_id),
    runId: String(row.run_id),
    ...(typeof row.fingerprint === 'string' ? { fingerprint: row.fingerprint } : {}),
    ...(typeof row.identity_json === 'string' ? { identityJson: row.identity_json } : {}),
    outcome: String(row.outcome),
    observedAt: String(row.observed_at),
  };
}

export function mapWorkUnitRow(row: Record<string, unknown>): ReviewWorkUnitRecord {
  return {
    id: String(row.id),
    repoId: String(row.repo_id),
    prNumber: Number(row.pr_number),
    triggerSource: String(row.trigger_source),
    workUnitKey: String(row.work_unit_key),
    ...(typeof row.run_id === 'string' ? { runId: row.run_id } : {}),
    status: String(row.status) as ReviewWorkUnitRecord['status'],
    createdAt: String(row.created_at),
  };
}

// ---------------------------------------------------------------------------
// Publication projection mapper (Dedup Task 8)
// ---------------------------------------------------------------------------

export function mapPublicationProjectionRow(
  row: Record<string, unknown>,
): PublicationProjectionRecord {
  return {
    id: String(row.id),
    trackedFindingId: String(row.tracked_finding_id),
    reviewRunId: String(row.review_run_id),
    ...(typeof row.comment_id === 'string' ? { commentId: row.comment_id } : {}),
    commentType: String(row.comment_type) as PublicationProjectionRecord['commentType'],
    projectionKey: String(row.projection_key),
    status: String(row.status) as PublicationProjectionRecord['status'],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
