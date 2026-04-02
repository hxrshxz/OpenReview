import type { ReviewRequest } from '../review/review-engine.js';
import type { LocalDiffTarget } from './git-diff.js';

export async function buildLocalReviewRequest(_input: {
  target: LocalDiffTarget;
  cwd?: string;
}): Promise<ReviewRequest> {
  throw new Error('S03_LOCAL_REVIEW_REQUEST_NOT_IMPLEMENTED');
}
