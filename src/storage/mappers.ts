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
} from './store.js';

import type { ReviewRequest, ReviewResult } from '../review/review-engine.js';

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
