export interface ReviewRequest {
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly title: string;
  readonly body: string;
  readonly diff: string;
}

export interface ReviewFinding {
  readonly path: string;
  readonly line: number;
  readonly severity: 'low' | 'medium' | 'high';
  readonly title: string;
  readonly body: string;
}

export interface ReviewResult {
  readonly summary: string;
  readonly findings: ReviewFinding[];
  readonly outcome: 'success' | 'neutral' | 'failure';
  readonly diagnostics?: {
    readonly errorCode: string;
    readonly message: string;
  };
}

export interface ReviewProvider {
  review(request: ReviewRequest): Promise<ReviewResult>;
}

export function createReviewEngine(provider: ReviewProvider): ReviewProvider {
  return {
    async review(_request) {
      void provider;
      throw new Error('S01_REVIEW_ENGINE_NOT_IMPLEMENTED');
    },
  };
}
