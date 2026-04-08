export const reviewOutcomes = ['success', 'neutral', 'failure'] as const;
export type ReviewOutcome = (typeof reviewOutcomes)[number];

export const reviewSeverities = ['critical', 'high', 'medium', 'low', 'nit'] as const;
export type ReviewSeverity = (typeof reviewSeverities)[number];

export const severityRank: Record<ReviewSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  nit: 4,
};

export const reviewErrorCodes = [
  'REVIEW_REQUEST_INVALID',
  'PROVIDER_CONFIG_INVALID',
  'PROVIDER_REQUEST_FAILED',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_AUTH_FAILED',
  'PROVIDER_CONTEXT_EXCEEDED',
  'PROVIDER_RESPONSE_INVALID',
] as const;
export type ReviewErrorCode = (typeof reviewErrorCodes)[number];

export interface ReviewRequestFile {
  readonly path: string;
  readonly additions?: number;
  readonly deletions?: number;
}

export interface ReviewRequestPolicy {
  readonly instructions?: string;
  readonly security?: {
    readonly mode?: 'standard' | 'security';
  };
  readonly paths?: {
    readonly include?: readonly string[];
    readonly exclude?: readonly string[];
  };
  readonly triggers?: {
    readonly automatic?: boolean;
    readonly commands?: boolean;
  };
  readonly limits?: {
    readonly maxFiles?: number;
    readonly maxDiffLines?: number;
    readonly maxComments?: number;
  };
}

export interface ReviewMemorySource {
  readonly path: string;
  readonly title: string;
  readonly excerpt: string;
}

export interface ReviewMemoryContext {
  readonly repository: string;
  readonly headSha: string;
  readonly generatedAt: string;
  readonly summary: string;
  readonly sources: readonly ReviewMemorySource[];
  readonly selectedSources?: readonly ReviewMemorySource[];
  readonly diagnostics?: {
    readonly candidateCount: number;
    readonly sourceCount: number;
    readonly selectionStatus?: 'hit' | 'miss' | 'stale';
    readonly selectedSourceCount?: number;
    readonly selectedPaths?: readonly string[];
    readonly reason?: string;
    readonly activeHeadSha?: string;
  };
}

export interface ReviewFeedbackContextEntry {
  readonly category: 'false_positive' | 'accepted_risk' | 'ignore' | 'helpful' | 'not_helpful';
  readonly reason: string;
  readonly findingPath?: string;
  readonly findingLine?: number;
  readonly findingFingerprint?: string;
}

export interface ReviewFeedbackContext {
  readonly summary: string;
  readonly entries: readonly ReviewFeedbackContextEntry[];
}

export interface ReviewRequest {
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly title: string;
  readonly body: string;
  readonly diff: string;
  readonly diffTruncated?: boolean;
  readonly files?: readonly ReviewRequestFile[];
  readonly reviewPolicy?: ReviewRequestPolicy;
  readonly feedbackContext?: ReviewFeedbackContext;
  readonly interactionIntent?: {
    readonly intent: 'explain' | 'summarize' | 'security' | 'rerun' | 'suppress';
    readonly triggerSource: 'automatic' | 'command';
  };
  readonly memoryContext?: ReviewMemoryContext;
  readonly codebaseContext?: {
    readonly repository: string;
    readonly headSha: string;
    readonly relevantNodes: readonly RepoIndexNode[];
    readonly indexStatus: 'ready' | 'stale' | 'missing';
  };
  readonly gotchaContext?: ReviewGotchaContext;
}

export interface ReviewGotchaEntry {
  readonly directive: 'SUPPRESS' | 'CAUTION' | 'CONVENTION';
  readonly category: string;
  readonly title: string;
  readonly description: string;
  readonly filePattern?: string;
}

export interface ReviewGotchaContext {
  readonly entries: readonly ReviewGotchaEntry[];
}

export interface ReviewFinding {
  readonly path: string;
  readonly line: number;
  readonly severity: ReviewSeverity;
  readonly title: string;
  readonly body: string;
  readonly confidence?: 'low' | 'medium' | 'high';
  readonly suggestion?: string;
  readonly reproductionSteps?: string;
  readonly owaspCategory?: string;
  readonly cweId?: string;
}

export interface RepoIndexRecord {
  readonly repository: string;
  readonly headSha: string;
  readonly treeJson: string;
  readonly nodeCount: number;
  readonly status: 'building' | 'ready' | 'failed';
  readonly errorMessage?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RepoIndexNode {
  readonly path: string;
  readonly type: 'directory' | 'file' | 'symbol';
  readonly summary?: string;
  readonly children?: readonly RepoIndexNode[];
}

export interface SecurityFinding extends ReviewFinding {
  readonly owaspCategory: string;
  readonly cweId: string;
}

export interface SecretDetectionResult {
  readonly path: string;
  readonly line: number;
  readonly ruleId: string;
  readonly description: string;
  readonly severity: ReviewSeverity;
}

export interface DependencyVulnerability {
  readonly packageName: string;
  readonly currentVersion: string;
  readonly advisoryId: string;
  readonly severity: ReviewSeverity;
  readonly title: string;
  readonly fixedVersion?: string;
  readonly ecosystemFile: string;
}

export interface ReviewUsage {
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
}

export interface ReviewDiagnostics {
  readonly provider?: string;
  readonly model?: string;
  readonly latencyMs?: number;
  readonly usage?: ReviewUsage;
  readonly warnings?: readonly string[];
  readonly errorCode?: ReviewErrorCode;
  readonly message?: string;
}

export interface PrComplexity {
  readonly fileCount: number;
  readonly totalAdditions: number;
  readonly totalDeletions: number;
  readonly concernCount: number;
  readonly verdict: string;
}

export interface ReviewResult {
  readonly summary: string;
  readonly walkthroughSummary?: string;
  readonly riskSummary?: string;
  readonly prComplexity?: PrComplexity;
  readonly findings: readonly ReviewFinding[];
  readonly outcome: ReviewOutcome;
  readonly diagnostics?: ReviewDiagnostics;
}

export interface ReviewPrompt {
  readonly system: string;
  readonly user: string;
  readonly responseSchema: string;
}

export interface ReviewProviderInput {
  readonly request: ReviewRequest;
  readonly prompt: ReviewPrompt;
}

export interface ReviewProvider {
  readonly name: string;
  readonly model: string;
  review(input: ReviewProviderInput): Promise<ReviewResult>;
}

export interface ReviewEngine {
  review(request: unknown): Promise<ReviewResult>;
}

export const REVIEW_FAILURE_SUMMARY = 'OpenReview could not complete the review.';
export const REVIEW_DEGRADED_SUMMARY = 'OpenReview completed with degraded provider output.';
export const REVIEW_INVALID_REQUEST_SUMMARY =
  'OpenReview could not review the pull request payload.';

// ---------------------------------------------------------------------------
// Unified pipeline types
// ---------------------------------------------------------------------------

/** Raw inputs to the unified review pipeline — source-adapter agnostic. */
export interface PipelineInput {
  readonly request: ReviewRequest;
  readonly feedbackContext?: ReviewFeedbackContext;
  readonly codebaseContext?: ReviewRequest['codebaseContext'];
  readonly gotchaContext?: ReviewGotchaContext;
  readonly rawDiff?: string;
  readonly changedFileContents?: readonly { readonly path: string; readonly content?: string }[];
  readonly prMetadata?: {
    readonly title?: string;
    readonly description?: string;
    readonly commitMessages?: readonly string[];
  };
  readonly fileContents?: ReadonlyMap<string, string>;
}

export interface PipelineResult {
  readonly result: ReviewResult;
  readonly filterBreakdown?: {
    readonly confidence: number;
    readonly noise: number;
    readonly severity: number;
    readonly total: number;
  };
  readonly scannerDiagnostics?: {
    readonly secretsFound: number;
    readonly dependencyVulns: number;
  };
  readonly reflectionDiagnostics?: {
    readonly dropped: number;
    readonly diagnostics: readonly string[];
  };
  readonly fingerprints?: ReadonlyMap<number, string>;
}
