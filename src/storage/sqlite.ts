/**
 * Barrel file — re-exports everything from the split storage modules
 * so that existing `import { … } from '…/storage/sqlite.js'` statements
 * continue to work without changes.
 */

export { initializeDatabase, ensureColumn, ensureWebhookDeliveriesHeadShaNullable } from './schema.js';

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
  type RepoGotchaRecord,
  type UpsertGotchaInput,
  type CreateReviewStateStoreOptions,
  type CreateWebhookDeliveryInput,
  type CreateReviewRunInput,
  type ReviewStateStore,
} from './store.js';
