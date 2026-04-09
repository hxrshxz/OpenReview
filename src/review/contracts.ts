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
  readonly impactContext?: ImpactContext | undefined;
  readonly promptRules?: readonly PromptRulePacket[] | undefined;
  readonly governedMemoryContext?: GovernedMemoryContext | undefined;
}

// ---------------------------------------------------------------------------
// Impact context types (Retrieval & Context Task 9)
// ---------------------------------------------------------------------------

export interface ImpactContextSlice {
  readonly path: string;
  readonly anchor?: string | undefined;
  readonly callees: readonly string[];
  readonly callers: readonly string[];
  readonly types: readonly string[];
}

export interface ImpactContext {
  readonly slices: readonly ImpactContextSlice[];
  readonly affectedModules: readonly string[];
  readonly dependencyChains: readonly string[];
}

// ---------------------------------------------------------------------------
// Prompt-rule packet types (Prompt Engineering Task 5)
// ---------------------------------------------------------------------------

export type PromptRuleSource =
  | 'static_repo_rule'
  | 'learned_preference'
  | 'session_context'
  | 'task_context';

export interface PromptRulePacket {
  readonly source: PromptRuleSource;
  readonly precedence: number;
  readonly content: string;
  readonly scope?: string | undefined;
  readonly confidence?: number | undefined;
}

export interface ReviewGotchaEntry {
  readonly directive: 'SUPPRESS' | 'CAUTION' | 'CONVENTION';
  readonly category: string;
  readonly title: string;
  readonly description: string;
  readonly filePattern?: string;
}

export interface ReviewGotchaRetrievalInput {
  readonly files?: readonly Pick<ReviewRequestFile, 'path'>[];
  readonly diff?: string;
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
  readonly imports?: readonly string[];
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
  readonly detectionKind: 'provider' | 'generic';
  readonly confidence: 'medium' | 'high';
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

export interface ReviewModelResult extends Omit<ReviewResult, 'outcome'> {
  readonly outcome: 'success' | 'neutral';
}

export type ReviewProviderResult = ReviewResult;

// ---------------------------------------------------------------------------
// Prompt rendering diagnostics (Retrieval & Context Task 10)
// ---------------------------------------------------------------------------

export interface PromptRenderingDiagnostics {
  readonly sectionsRendered: readonly string[];
  readonly totalTokenEstimate: number;
  readonly truncatedSections: readonly string[];
  readonly omittedSections: readonly string[];
}

export interface ReviewPrompt {
  readonly system: string;
  readonly user: string;
  readonly responseSchema: string;
  readonly structuredOutput: {
    readonly openai: OpenAIJsonSchemaPayload;
    readonly anthropic: AnthropicToolInputSchema;
    readonly gemini: GeminiResponseSchema;
  };
  readonly renderingDiagnostics?: PromptRenderingDiagnostics;
}

export interface JsonSchemaProperty {
  readonly type?: string | readonly string[];
  readonly enum?: readonly string[];
  readonly nullable?: boolean;
  readonly minLength?: number;
  readonly minimum?: number;
  readonly items?: JsonSchemaProperty;
  readonly properties?: Record<string, JsonSchemaProperty>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
}

export interface OpenAIJsonSchemaPayload {
  readonly name: string;
  readonly strict: boolean;
  readonly schema: JsonSchemaProperty;
}

export type AnthropicToolInputSchema = JsonSchemaProperty;

export interface GeminiResponseSchema {
  readonly type?: 'string' | 'number' | 'integer' | 'object' | 'array';
  readonly enum?: readonly string[];
  readonly nullable?: boolean;
  readonly minLength?: number;
  readonly minimum?: number;
  readonly items?: GeminiResponseSchema;
  readonly properties?: Record<string, GeminiResponseSchema>;
  readonly required?: readonly string[];
  readonly propertyOrdering?: readonly string[];
}

export interface ReviewProviderInput {
  readonly request: ReviewRequest;
  readonly prompt: ReviewPrompt;
}

export interface ReviewProvider {
  readonly name: string;
  readonly model: string;
  review(input: ReviewProviderInput): Promise<ReviewProviderResult>;
}

export interface ReviewEngine {
  review(request: unknown): Promise<ReviewResult>;
}

export const REVIEW_FAILURE_SUMMARY = 'OpenReview could not complete the review.';
export const REVIEW_DEGRADED_SUMMARY = 'OpenReview completed with degraded provider output.';
export const REVIEW_INVALID_REQUEST_SUMMARY =
  'OpenReview could not review the pull request payload.';

// ---------------------------------------------------------------------------
// Security finding state types (pipeline-internal, not provider-facing)
// ---------------------------------------------------------------------------

/** Validation/suppression/evidence state for a secret finding in the pipeline. */
export interface SecretFindingState {
  readonly validationState: 'validated' | 'unvalidated' | 'invalid' | 'unknown';
  readonly suppressionState: 'active' | 'suppressed' | 'baselined';
  readonly evidenceState: 'provider_matched' | 'generic_matched' | 'pattern_only';
}

/** Advisory/reachability/exploitability state for a dependency finding in the pipeline. */
export interface DependencyFindingState {
  readonly advisoryState: 'known_vuln' | 'no_advisory' | 'withdrawn' | 'unknown';
  readonly reachabilityState: 'reachable' | 'unreachable' | 'unknown';
  readonly exploitabilityState: 'exploitable' | 'not_exploitable' | 'unknown';
  readonly maliciousPackageState?: 'suspected' | 'not_suspected' | 'unknown';
  readonly vexState?: 'affected' | 'not_affected' | 'fixed' | 'under_investigation' | 'unknown';
}

/** Enriched secret detection result carrying pipeline-internal state. */
export interface StatefulSecretFinding extends SecretDetectionResult {
  readonly state: SecretFindingState;
}

/** Enriched dependency vulnerability carrying pipeline-internal state. */
export interface StatefulDependencyFinding extends DependencyVulnerability {
  readonly state: DependencyFindingState;
}

/** Aggregate counts for security scanner diagnostics. */
export interface SecurityScanDiagnostics {
  readonly secrets: {
    readonly validated: number;
    readonly suppressed: number;
    readonly baselined: number;
    readonly unknown: number;
  };
  readonly dependencies: {
    readonly knownVuln: number;
    readonly reachable: number;
    readonly fixable: number;
    readonly maliciousSuspected: number;
    readonly suppressed: number;
    readonly vexAdjusted: number;
  };
}

// ---------------------------------------------------------------------------
// Pipeline diagnostics (pipeline-internal, not provider-facing)
// ---------------------------------------------------------------------------

/** Verifier outcome counts from the finding-verifier stage. */
export interface VerifierOutcomeCounts {
  readonly supported: number;
  readonly unsupported: number;
  readonly skipped: number;
  readonly error: number;
}

/** Counts keyed by suppression stage. */
export interface SuppressionBreakdown {
  readonly blocklist: number;
  readonly qualityFilter: number;
  readonly actionability_gate: number;
  readonly evidence_gate: number;
  readonly reflection: number;
  readonly dedup: number;
  readonly historical: number;
  readonly reranker: number;
}

/** Publication budget tracking. */
export interface PublicationBudget {
  readonly total: number;
  readonly selected: number;
  readonly overflow: number;
}

/** A cluster of semantically-duplicate findings sharing a root cause. */
export interface FindingCluster {
  readonly representative: ReviewFinding;
  readonly duplicates: readonly ReviewFinding[];
  readonly clusterKey: string;
  readonly size: number;
}

/** Comprehensive diagnostics for the review pipeline run. */
export interface PipelineDiagnostics {
  readonly verifierOutcomes: VerifierOutcomeCounts;
  readonly suppressionBreakdown: SuppressionBreakdown;
  readonly publicationBudget: PublicationBudget;
  readonly overflowSummary?: string;
  readonly security?: SecurityScanDiagnostics;
  readonly expandedFilter?: ExpandedFilterDiagnostics;
}

// ---------------------------------------------------------------------------
// Expanded filter diagnostics (Prompt Engineering Task 7)
// ---------------------------------------------------------------------------

/** Reason why evidence-required gate rejected a finding. */
export interface EvidenceRejection {
  readonly findingTitle: string;
  readonly reason: string;
}

/** Record of a novelty gate match against a known false-positive pattern. */
export interface NoveltyGateMatch {
  readonly findingTitle: string;
  readonly matchedPattern: string;
  readonly confidence: number;
}

/** Per-gate pass/fail counts and detailed rejection reasons. */
export interface ExpandedFilterDiagnostics {
  readonly evidenceRequired: {
    readonly passed: number;
    readonly downgraded: number;
    readonly rejections: readonly EvidenceRejection[];
  };
  readonly noveltyGate: {
    readonly passed: number;
    readonly suppressed: number;
    readonly matches: readonly NoveltyGateMatch[];
  };
  readonly precisionMode: {
    readonly enabled: boolean;
    readonly kept: number;
    readonly discarded: number;
  };
}

/** Known false-positive pattern entry from gotcha history. */
export interface FalsePositivePattern {
  readonly pattern: string;
  readonly category: string;
  readonly confidence: number;
  readonly lastSeenAt: string;
  /** If set, recent correction overrides this pattern. */
  readonly correctedAt?: string;
}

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
    readonly actionability?: number;
    readonly evidence?: number;
    readonly evidenceRequired?: number;
    readonly novelty?: number;
    readonly precision?: number;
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
  readonly verifierFindings?: readonly {
    readonly finding: ReviewFinding;
    readonly outcome: 'supported' | 'unsupported' | 'insufficient_evidence';
    readonly reason?: string;
    readonly evidence?: string;
  }[];
  readonly fingerprints?: ReadonlyMap<number, string>;
  readonly observations?: readonly FindingObservation[];
  readonly diagnostics?: PipelineDiagnostics;
  readonly securityFindings?: {
    readonly secrets: readonly StatefulSecretFinding[];
    readonly dependencies: readonly StatefulDependencyFinding[];
  };
}

// ---------------------------------------------------------------------------
// Governed memory types (Learning & Memory)
// ---------------------------------------------------------------------------

export const memoryKinds = [
  'static_rule',
  'session_memory',
  'learned_preference',
  'suppression',
  'exemplar',
] as const;
export type MemoryKind = (typeof memoryKinds)[number];

export const evidenceStrengths = ['strong', 'medium', 'weak'] as const;
export type EvidenceStrength = (typeof evidenceStrengths)[number];

export const memoryLifecycleStates = [
  'provisional',
  'confirmed',
  'approved',
  'contradicted',
  'expired',
  'revoked',
] as const;
export type MemoryLifecycleState = (typeof memoryLifecycleStates)[number];

export const lifecycleEvents = ['confirm', 'approve', 'contradict', 'expire', 'revoke'] as const;
export type LifecycleEvent = (typeof lifecycleEvents)[number];

export interface EvidenceCounts {
  readonly strong: number;
  readonly medium: number;
  readonly weak: number;
}

export interface GovernedMemory {
  readonly id: string;
  readonly kind: MemoryKind;
  readonly lifecycleState: MemoryLifecycleState;
  readonly evidenceStrength: EvidenceStrength;
  readonly content: string;
  readonly scope: 'repo' | 'org' | 'global';
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expiresAt?: string;
  readonly evidenceCounts: EvidenceCounts;
}

// ---------------------------------------------------------------------------
// Governed memory context (Task 4 — context assembly)
// ---------------------------------------------------------------------------

export interface Suppression {
  readonly id: string;
  readonly repoId: string;
  readonly memoryId?: string;
  readonly reason: string;
  readonly actor: string;
  readonly scope: 'baseline' | 'finding' | 'pattern';
  readonly status: 'active' | 'expired' | 'revoked';
  readonly createdAt: string;
  readonly expiresAt?: string;
}

export interface GovernedMemoryDiagnostics {
  readonly totalMemories: number;
  readonly activeSuppressions: number;
  readonly staleMemories: number;
  readonly contradictions: number;
}

export interface GovernedMemoryContext {
  readonly staticRules: string[];
  readonly learnedGuidance: GovernedMemory[];
  readonly activeSuppressions: Suppression[];
  readonly sessionMemory?: GovernedMemory[];
  readonly diagnostics: GovernedMemoryDiagnostics;
}

// ---------------------------------------------------------------------------
// Finding identity types (Deduplication & Tracking)
// ---------------------------------------------------------------------------

export interface FindingIdentity {
  /** Normalized category/rule identifier derived from finding category + title. */
  readonly ruleKey: string;
  /** Primary file location with optional line range. */
  readonly primaryLocation: {
    readonly path: string;
    readonly lineRange?: readonly [number, number];
  };
  /** Hash of the relevant code snippet (normalized whitespace). */
  readonly snippetHash: string;
  /** Hash of surrounding context (file path + nearby content). */
  readonly contextHash: string;
  /** Legacy fingerprint compatible with existing fingerprintFinding(). */
  readonly legacyFingerprint: string;
  /** Deterministic serialization of all identity parts for comparison. */
  readonly composite: string;
}

// ---------------------------------------------------------------------------
// Finding observation types (Deduplication & Tracking)
// ---------------------------------------------------------------------------

/** Outcome of a finding within a single pipeline run. */
export type FindingOutcome = 'published' | 'filtered' | 'suppressed' | 'deduped';

/** Per-run observation record for a single finding. */
export interface FindingObservation {
  /** Legacy fingerprint for backward compatibility. */
  readonly fingerprint: string;
  /** Structured identity when available. */
  readonly identity?: FindingIdentity;
  /** ISO 8601 timestamp when the observation was recorded. */
  readonly observedAt: string;
  /** Unique identifier for the pipeline run. */
  readonly runId: string;
  /** Outcome of this finding in the pipeline. */
  readonly outcome?: FindingOutcome;
}

// ---------------------------------------------------------------------------
// Reconciliation types (Deduplication & Tracking)
// ---------------------------------------------------------------------------

/** Lifecycle outcome of a finding across review runs. */
export type ReconciliationOutcome =
  | 'new'
  | 'persisting'
  | 'moved'
  | 'mutated'
  | 'gone_fixed'
  | 'gone_removed'
  | 'ambiguous';

/** A finding annotated with its reconciliation outcome. */
export interface ReconciledFinding {
  /** The review finding being classified. */
  readonly finding: ReviewFinding;
  /** How this finding relates to the previous run. */
  readonly outcome: ReconciliationOutcome;
  /** Identity from the previous run that matched, when applicable. */
  readonly previousIdentity?: FindingIdentity;
  /** Confidence of the match (0 = no match, 1 = exact). */
  readonly matchConfidence: number;
}

// ---------------------------------------------------------------------------
// Persisted security finding state (Task 3 — suppression / baseline)
// ---------------------------------------------------------------------------

export type SecurityFindingType = 'secret' | 'dependency';
export type SecuritySuppressionState = 'active' | 'suppressed' | 'baselined';

/** Row shape for the `security_finding_states` table. */
export interface SecurityFindingStateRecord {
  readonly id: string;
  readonly repoId: string;
  readonly findingType: SecurityFindingType;
  readonly findingFingerprint: string;
  readonly suppressionState: SecuritySuppressionState;
  readonly reason: string;
  readonly actor: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expiresAt?: string;
}

// ---------------------------------------------------------------------------
// Secret verification / triage result types (Task 4)
// ---------------------------------------------------------------------------

export type SecretVerificationStatus = 'valid' | 'invalid' | 'unknown' | 'not_supported' | 'error';

/** Outcome of an active secret verification check. */
export interface SecretVerificationResult {
  readonly status: SecretVerificationStatus;
  readonly provider?: string;
  readonly checkedAt: string;
}

export type SecretTriageDecision = 'likely_secret' | 'likely_safe' | 'ambiguous';

/** Outcome of triage on an ambiguous generic secret match. */
export interface SecretTriageResult {
  readonly decision: SecretTriageDecision;
  readonly confidence: number;
  readonly reason: string;
}

// ---------------------------------------------------------------------------
// Prompt budget types (Prompt Engineering Task 6)
// ---------------------------------------------------------------------------

export type PromptBucketPriority = 'mandatory' | 'optional';

export const promptBucketNames = [
  'mission',
  'rubric',
  'diff',
  'prompt_rules',
  'codebase_context',
  'impact_context',
  'memory_context',
  'instructions',
] as const;
export type PromptBucketName = (typeof promptBucketNames)[number];

/** A single prompt section with priority and budget cap. */
export interface PromptBucket {
  readonly name: PromptBucketName | string;
  readonly priority: PromptBucketPriority;
  readonly maxTokens?: number | undefined;
  readonly content: string;
}

/** Result of deterministic prompt budget allocation. */
export interface PromptBudgetPlan {
  readonly totalBudget: number;
  readonly buckets: readonly PromptBucket[];
  readonly usedTokens: number;
  readonly truncated: readonly string[];
  readonly omitted: readonly string[];
}

// ---------------------------------------------------------------------------
// Normalized advisory types (Security Task 6)
// ---------------------------------------------------------------------------

/** Source-agnostic normalized advisory shape. */
export interface NormalizedAdvisory {
  readonly id: string;
  readonly aliases: readonly string[];
  readonly source: string;
  readonly severity: string;
  readonly cvssScore?: number;
  readonly title: string;
  readonly description: string;
  readonly fixedVersions: readonly string[];
  readonly withdrawn: boolean;
  readonly affectedVersionRange?: string;
  readonly references: readonly string[];
}

/** Correlation result: advisories matched to a specific package + version. */
export interface AdvisoryCorrelation {
  readonly package: string;
  readonly version: string;
  readonly advisories: readonly NormalizedAdvisory[];
  readonly mergedSeverity: string;
  readonly fixGuidance?: string;
}

// ---------------------------------------------------------------------------
// Reachability and malicious-package types (Security Task 7)
// ---------------------------------------------------------------------------

/** Result of local reachability analysis for a dependency. */
export interface ReachabilityResult {
  readonly package: string;
  readonly reachable: boolean | 'unknown';
  readonly importedBy: readonly string[];
  readonly changedImports: boolean;
}

/** Malicious-package heuristic indicators for a dependency. */
export interface MaliciousPackageIndicator {
  readonly package: string;
  readonly indicators: readonly string[];
  readonly riskLevel: 'high' | 'medium' | 'low';
  readonly isNew: boolean;
}

// ---------------------------------------------------------------------------
// Detailed suppression types (Learning & Memory Task 6)
// ---------------------------------------------------------------------------

export type SuppressionScope = 'baseline' | 'finding' | 'pattern';

/**
 * A detailed suppression record with full lifecycle metadata.
 * Extends the base Suppression with matching criteria and expiry.
 */
export interface DetailedSuppression extends Suppression {
  /** Exact finding fingerprint for finding-scope suppressions. */
  readonly fingerprint?: string;
  /** Glob-style path pattern for pattern-scope suppressions. */
  readonly pathPattern?: string;
  /** Finding category to match for pattern-scope suppressions. */
  readonly category?: string;
  /** Finding title to match for finding-scope suppressions. */
  readonly title?: string;
}

// ---------------------------------------------------------------------------
// Finding reranker types (Learning & Memory Task 9)
// ---------------------------------------------------------------------------

import type { ExemplarRecord } from '../storage/store.js';

/** Input for reranking a single finding against memory signals. */
export interface RerankInput {
  readonly finding: ReviewFinding;
  readonly suppressions: readonly DetailedSuppression[];
  readonly memories: readonly GovernedMemory[];
  readonly exemplars: readonly ExemplarRecord[];
  readonly baseScore: number;
}

/** A single score adjustment with provenance. */
export interface ScoreAdjustment {
  readonly source: string;
  readonly delta: number;
  readonly reason: string;
}

/** Result of reranking a single finding. */
export interface RerankResult {
  readonly finding: ReviewFinding;
  readonly finalScore: number;
  readonly adjustments: readonly ScoreAdjustment[];
  readonly suppressed: boolean;
}

// ---------------------------------------------------------------------------
// SBOM / VEX types (Security Task 8)
// ---------------------------------------------------------------------------

/** A package entry extracted from a CycloneDX or SPDX SBOM document. */
export interface SBOMPackageEntry {
  readonly name: string;
  readonly version: string;
  readonly purl?: string;
  readonly licenses: readonly string[];
  readonly supplier?: string;
}

/** VEX status values as defined by OpenVEX / CycloneDX VEX. */
export type VEXStatus = 'not_affected' | 'fixed' | 'under_investigation' | 'affected';

/** A single VEX statement mapping a vulnerability to a product status. */
export interface VEXStatement {
  readonly vulnerability: string;
  readonly product: string;
  readonly status: VEXStatus;
  readonly justification?: string;
  readonly actionStatement?: string;
}
