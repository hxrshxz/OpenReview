import type { ReviewResult } from '../review/review-engine.js';

export function renderLocalReviewResult(_result: ReviewResult): string {
  throw new Error('S03_OUTPUT_RENDERER_NOT_IMPLEMENTED');
}
