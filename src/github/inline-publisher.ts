import type { ReviewResult } from '../review/review-engine.js';

export interface InlineFindingPublicationInput {
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly reviewResult: ReviewResult;
}

export interface InlineFindingPublisher {
  publish(input: InlineFindingPublicationInput): Promise<{
    status: 'published' | 'partial';
    inlineComments: Array<{ commentId: string; path: string; line: number }>;
    unmappedFindings: Array<{ path: string; line: number; title: string }>;
    diagnostics?: {
      errorCode: 'INLINE_FINDING_UNMAPPED';
      message: string;
    };
  }>;
}

export function createInlineFindingPublisher(): InlineFindingPublisher {
  return {
    async publish(_input) {
      throw new Error('S02_INLINE_PUBLISHER_NOT_IMPLEMENTED');
    },
  };
}
