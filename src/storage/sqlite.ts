/**
 * Barrel file — re-exports everything from the split storage modules
 * so that existing `import { … } from '…/storage/sqlite.js'` statements
 * continue to work without changes.
 */

export {
  initializeDatabase,
  ensureColumn,
  ensureWebhookDeliveriesHeadShaNullable,
} from './schema.js';

export {
  mapWebhookDelivery,
  mapReviewRun,
  mapReviewPublication,
  mapReviewFeedback,
  mapRepoIndex,
  mapRepoGotcha,
  isSqliteConstraintError,
  createFindingFingerprint,
  MAX_REVIEW_FEEDBACK_PER_PULL_REQUEST,
  rowToGovernedMemory,
  rowToSuppression,
  rowToExemplar,
  governedMemoryToRow,
  mapGotchaToGovernedMemory,
  mapTrackedFindingRow,
  mapFindingObservationRow,
  mapWorkUnitRow,
  mapPublicationProjectionRow,
} from './mappers.js';

export {
  createReviewStateStore,
  type ReviewRunPhase,
  type ReviewRunStatus,
  type RepoIndexStatus,
  type GotchaPatternType,
  type WebhookDeliveryRecord,
  type ReviewRunRecord,
  type ReviewPublicationRecord,
  type ReviewFeedbackRecord,
  type RepoIndexRecord,
  type RepoMemoryEmbeddingRecord,
  type RepoGotchaRecord,
  type UpsertGotchaInput,
  type CreateReviewStateStoreOptions,
  type CreateWebhookDeliveryInput,
  type CreateReviewRunInput,
  type ReviewStateStore,
  type GovernedMemoryRecord,
  type SuppressionRecord,
  type ExemplarRecord,
  type TrackedFindingRecord,
  type TrackedFindingState,
  type FindingObservationRecord,
  type ReviewWorkUnitRecord,
  type WorkUnitStatus,
  type DiffMode,
  type DiffFallbackReason,
  type PublicationProjectionRecord,
  type ProjectionCommentType,
  type ProjectionStatus,
} from './store.js';
