import { z } from 'zod';

import { reviewErrorCodes, reviewOutcomes, reviewSeverities, type ReviewRequest, type ReviewResult } from './contracts.js';

const reviewRequestFileSchema = z.object({
  path: z.string().min(1, 'File path is required'),
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
});

const reviewRequestPolicySchema = z.object({
  instructions: z.string().min(1).optional(),
  security: z.object({
    mode: z.enum(['standard', 'security']).optional(),
  }).optional(),
  paths: z.object({
    include: z.array(z.string().min(1)).optional(),
    exclude: z.array(z.string().min(1)).optional(),
  }).optional(),
  triggers: z.object({
    automatic: z.boolean().optional(),
    commands: z.boolean().optional(),
  }).optional(),
  limits: z.object({
    maxFiles: z.number().int().positive().optional(),
    maxDiffLines: z.number().int().positive().optional(),
    maxComments: z.number().int().positive().optional(),
  }).optional(),
});

const reviewFeedbackContextEntrySchema = z.object({
  category: z.enum(['false_positive', 'accepted_risk', 'ignore', 'helpful', 'not_helpful']),
  reason: z.string().min(1),
  findingPath: z.string().min(1).optional(),
  findingLine: z.number().int().positive().optional(),
  findingFingerprint: z.string().min(1).optional(),
});

const reviewFeedbackContextSchema = z.object({
  summary: z.string().min(1),
  entries: z.array(reviewFeedbackContextEntrySchema),
});

const reviewInteractionIntentSchema = z.object({
  intent: z.enum(['explain', 'summarize', 'security', 'rerun', 'suppress']),
  triggerSource: z.enum(['automatic', 'command']),
});

const reviewMemorySourceSchema = z.object({
  path: z.string().min(1, 'Memory source path is required'),
  title: z.string().min(1, 'Memory source title is required'),
  excerpt: z.string().min(1, 'Memory source excerpt is required'),
});

const reviewMemoryContextSchema = z.object({
  repository: z.string().min(1, 'Memory repository is required'),
  headSha: z.string().min(1, 'Memory head SHA is required'),
  generatedAt: z.string().min(1, 'Memory generatedAt is required'),
  summary: z.string().min(1, 'Memory summary is required'),
  sources: z.array(reviewMemorySourceSchema),
  selectedSources: z.array(reviewMemorySourceSchema).optional(),
  diagnostics: z.object({
    candidateCount: z.number().int().nonnegative(),
    sourceCount: z.number().int().nonnegative(),
    selectionStatus: z.enum(['hit', 'miss', 'stale']).optional(),
    selectedSourceCount: z.number().int().nonnegative().optional(),
    selectedPaths: z.array(z.string().min(1)).optional(),
    reason: z.string().min(1).optional(),
    activeHeadSha: z.string().min(1).optional(),
  }).optional(),
});

const repoIndexNodeBaseSchema = z.object({
  path: z.string().min(1, 'Index node path is required'),
  type: z.enum(['directory', 'file', 'symbol']),
  summary: z.string().min(1).optional(),
});

type RepoIndexNodeInput = z.input<typeof repoIndexNodeBaseSchema> & {
  children?: RepoIndexNodeInput[] | undefined;
};

const repoIndexNodeSchema: z.ZodType<RepoIndexNodeInput> = repoIndexNodeBaseSchema.extend({
  children: z.lazy(() => z.array(repoIndexNodeSchema)).optional(),
});

const codebaseContextSchema = z.object({
  repository: z.string().min(1, 'Codebase context repository is required'),
  headSha: z.string().min(1, 'Codebase context head SHA is required'),
  relevantNodes: z.array(repoIndexNodeSchema),
  indexStatus: z.enum(['ready', 'stale', 'missing']),
});

export const reviewRequestSchema = z.object({
  repository: z.string().min(1, 'Repository is required'),
  pullRequestNumber: z.number().int().positive('Pull request number must be positive'),
  headSha: z.string().min(1, 'Head SHA is required'),
  title: z.string().min(1, 'Title is required'),
  body: z.string(),
  diff: z.string().min(1, 'Diff is required'),
  diffTruncated: z.boolean().optional(),
  files: z.array(reviewRequestFileSchema).optional(),
  reviewPolicy: reviewRequestPolicySchema.optional(),
  feedbackContext: reviewFeedbackContextSchema.optional(),
  interactionIntent: reviewInteractionIntentSchema.optional(),
  memoryContext: reviewMemoryContextSchema.optional(),
  codebaseContext: codebaseContextSchema.optional(),
  gotchaContext: z.object({
    entries: z.array(z.object({
      directive: z.enum(['SUPPRESS', 'CAUTION', 'CONVENTION']),
      category: z.string().min(1),
      title: z.string().min(1),
      description: z.string().min(1),
      filePattern: z.string().min(1).optional(),
    })),
  }).optional(),
});

export const reviewFindingSchema = z.object({
  path: z.string().min(1, 'Finding path is required'),
  line: z.number().int().nonnegative('Finding line must be non-negative'),
  severity: z.enum(reviewSeverities),
  title: z.string().min(1, 'Finding title is required'),
  body: z.string().min(1, 'Finding body is required'),
  confidence: z.enum(['low', 'medium', 'high']).optional(),
  suggestion: z.string().min(1, 'Finding suggestion must not be empty').optional(),
  reproductionSteps: z.string().min(1, 'Finding reproduction steps must not be empty').optional(),
  owaspCategory: z.string().min(1, 'Finding OWASP category must not be empty').optional(),
  cweId: z.string().min(1, 'Finding CWE ID must not be empty').optional(),
});

export const reviewUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative().optional(),
  completionTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
});

export const reviewDiagnosticsSchema = z.object({
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  latencyMs: z.number().nonnegative().optional(),
  usage: reviewUsageSchema.optional(),
  warnings: z.array(z.string().min(1)).optional(),
  errorCode: z.enum(reviewErrorCodes).optional(),
  message: z.string().min(1).optional(),
});

export const prComplexitySchema = z.object({
  fileCount: z.number().int().nonnegative(),
  totalAdditions: z.number().int().nonnegative(),
  totalDeletions: z.number().int().nonnegative(),
  concernCount: z.number().int().nonnegative(),
  verdict: z.string().min(1, 'PR complexity verdict is required'),
});

export const reviewResultSchema = z.object({
  summary: z.string().min(1, 'Summary is required'),
  walkthroughSummary: z.string().min(1, 'Walkthrough summary must not be empty').optional(),
  riskSummary: z.string().min(1, 'Risk summary must not be empty').optional(),
  prComplexity: prComplexitySchema.optional(),
  findings: z.array(reviewFindingSchema),
  outcome: z.enum(reviewOutcomes),
  diagnostics: reviewDiagnosticsSchema.optional(),
});

export interface ReviewSchemaIssue {
  path: string;
  message: string;
}

export class ReviewSchemaError extends Error {
  readonly code: 'REVIEW_REQUEST_INVALID' | 'REVIEW_RESULT_INVALID';
  readonly issues: ReviewSchemaIssue[];

  constructor(code: 'REVIEW_REQUEST_INVALID' | 'REVIEW_RESULT_INVALID', message: string, issues: ReviewSchemaIssue[]) {
    super(message);
    this.name = 'ReviewSchemaError';
    this.code = code;
    this.issues = issues;
  }
}

function formatIssues(issues: z.ZodIssue[]): ReviewSchemaIssue[] {
  return issues.map((issue) => ({
    path: issue.path.join('.') || 'root',
    message: issue.message,
  }));
}

function normalizeReviewRequestFile(file: z.output<typeof reviewRequestFileSchema>) {
  return {
    path: file.path,
    ...(typeof file.additions === 'number' ? { additions: file.additions } : {}),
    ...(typeof file.deletions === 'number' ? { deletions: file.deletions } : {}),
  };
}

function normalizeReviewRequestPolicy(policy: z.output<typeof reviewRequestPolicySchema>) {
  return {
    ...(policy.instructions ? { instructions: policy.instructions } : {}),
    ...(policy.security?.mode ? { security: { mode: policy.security.mode } } : {}),
    ...(policy.paths
      ? {
          paths: {
            ...(policy.paths.include ? { include: policy.paths.include } : {}),
            ...(policy.paths.exclude ? { exclude: policy.paths.exclude } : {}),
          },
        }
      : {}),
    ...(policy.triggers
      ? {
          triggers: {
            ...(typeof policy.triggers.automatic === 'boolean' ? { automatic: policy.triggers.automatic } : {}),
            ...(typeof policy.triggers.commands === 'boolean' ? { commands: policy.triggers.commands } : {}),
          },
        }
      : {}),
    ...(policy.limits
      ? {
          limits: {
            ...(typeof policy.limits.maxFiles === 'number' ? { maxFiles: policy.limits.maxFiles } : {}),
            ...(typeof policy.limits.maxDiffLines === 'number' ? { maxDiffLines: policy.limits.maxDiffLines } : {}),
            ...(typeof policy.limits.maxComments === 'number' ? { maxComments: policy.limits.maxComments } : {}),
          },
        }
      : {}),
  };
}

function normalizeReviewFeedbackContext(feedbackContext: z.output<typeof reviewFeedbackContextSchema>) {
  return {
    summary: feedbackContext.summary,
    entries: feedbackContext.entries.map((entry) => ({
      category: entry.category,
      reason: entry.reason,
      ...(entry.findingPath ? { findingPath: entry.findingPath } : {}),
      ...(typeof entry.findingLine === 'number' ? { findingLine: entry.findingLine } : {}),
      ...(entry.findingFingerprint ? { findingFingerprint: entry.findingFingerprint } : {}),
    })),
  };
}

function normalizeReviewInteractionIntent(intent: z.output<typeof reviewInteractionIntentSchema>) {
  return {
    intent: intent.intent,
    triggerSource: intent.triggerSource,
  };
}

function normalizeReviewMemoryContext(memoryContext: z.output<typeof reviewMemoryContextSchema>) {
  return {
    repository: memoryContext.repository,
    headSha: memoryContext.headSha,
    generatedAt: memoryContext.generatedAt,
    summary: memoryContext.summary,
    sources: memoryContext.sources.map((source) => ({
      path: source.path,
      title: source.title,
      excerpt: source.excerpt,
    })),
    ...(memoryContext.selectedSources
      ? {
          selectedSources: memoryContext.selectedSources.map((source) => ({
            path: source.path,
            title: source.title,
            excerpt: source.excerpt,
          })),
        }
      : {}),
    ...(memoryContext.diagnostics
      ? {
          diagnostics: {
            candidateCount: memoryContext.diagnostics.candidateCount,
            sourceCount: memoryContext.diagnostics.sourceCount,
            ...(memoryContext.diagnostics.selectionStatus ? { selectionStatus: memoryContext.diagnostics.selectionStatus } : {}),
            ...(typeof memoryContext.diagnostics.selectedSourceCount === 'number'
              ? { selectedSourceCount: memoryContext.diagnostics.selectedSourceCount }
              : {}),
            ...(memoryContext.diagnostics.selectedPaths ? { selectedPaths: memoryContext.diagnostics.selectedPaths } : {}),
            ...(memoryContext.diagnostics.reason ? { reason: memoryContext.diagnostics.reason } : {}),
            ...(memoryContext.diagnostics.activeHeadSha ? { activeHeadSha: memoryContext.diagnostics.activeHeadSha } : {}),
          },
        }
      : {}),
  };
}

function normalizeReviewUsage(usage: z.output<typeof reviewUsageSchema>) {
  return {
    ...(typeof usage.promptTokens === 'number' ? { promptTokens: usage.promptTokens } : {}),
    ...(typeof usage.completionTokens === 'number' ? { completionTokens: usage.completionTokens } : {}),
    ...(typeof usage.totalTokens === 'number' ? { totalTokens: usage.totalTokens } : {}),
  };
}

function normalizeReviewDiagnostics(diagnostics: z.output<typeof reviewDiagnosticsSchema>) {
  return {
    ...(diagnostics.provider ? { provider: diagnostics.provider } : {}),
    ...(diagnostics.model ? { model: diagnostics.model } : {}),
    ...(typeof diagnostics.latencyMs === 'number' ? { latencyMs: diagnostics.latencyMs } : {}),
    ...(diagnostics.usage ? { usage: normalizeReviewUsage(diagnostics.usage) } : {}),
    ...(diagnostics.warnings ? { warnings: diagnostics.warnings } : {}),
    ...(diagnostics.errorCode ? { errorCode: diagnostics.errorCode } : {}),
    ...(diagnostics.message ? { message: diagnostics.message } : {}),
  };
}

function normalizeRepoIndexNode(node: RepoIndexNodeInput): { path: string; type: 'directory' | 'file' | 'symbol'; summary?: string; children?: { path: string; type: 'directory' | 'file' | 'symbol'; summary?: string }[] } {
  return {
    path: node.path,
    type: node.type,
    ...(node.summary ? { summary: node.summary } : {}),
    ...(node.children ? { children: node.children.map(normalizeRepoIndexNode) } : {}),
  };
}

function normalizeCodebaseContext(context: z.output<typeof codebaseContextSchema>) {
  return {
    repository: context.repository,
    headSha: context.headSha,
    relevantNodes: context.relevantNodes.map(normalizeRepoIndexNode),
    indexStatus: context.indexStatus,
  };
}

function normalizeGotchaContext(context: { entries: Array<{ directive: 'SUPPRESS' | 'CAUTION' | 'CONVENTION'; category: string; title: string; description: string; filePattern?: string | undefined }> }) {
  return {
    entries: context.entries.map((entry) => ({
      directive: entry.directive,
      category: entry.category,
      title: entry.title,
      description: entry.description,
      ...(entry.filePattern ? { filePattern: entry.filePattern } : {}),
    })),
  };
}

export function parseReviewRequest(input: unknown): ReviewRequest {
  const parsed = reviewRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ReviewSchemaError(
      'REVIEW_REQUEST_INVALID',
      'Review request failed validation',
      formatIssues(parsed.error.issues),
    );
  }

  return {
    repository: parsed.data.repository,
    pullRequestNumber: parsed.data.pullRequestNumber,
    headSha: parsed.data.headSha,
    title: parsed.data.title,
    body: parsed.data.body,
    diff: parsed.data.diff,
    ...(parsed.data.diffTruncated === true ? { diffTruncated: true } : {}),
    ...(parsed.data.files ? { files: parsed.data.files.map(normalizeReviewRequestFile) } : {}),
    ...(parsed.data.reviewPolicy ? { reviewPolicy: normalizeReviewRequestPolicy(parsed.data.reviewPolicy) } : {}),
    ...(parsed.data.feedbackContext ? { feedbackContext: normalizeReviewFeedbackContext(parsed.data.feedbackContext) } : {}),
    ...(parsed.data.interactionIntent ? { interactionIntent: normalizeReviewInteractionIntent(parsed.data.interactionIntent) } : {}),
    ...(parsed.data.memoryContext ? { memoryContext: normalizeReviewMemoryContext(parsed.data.memoryContext) } : {}),
    ...(parsed.data.codebaseContext ? { codebaseContext: normalizeCodebaseContext(parsed.data.codebaseContext) } : {}),
    ...(parsed.data.gotchaContext ? { gotchaContext: normalizeGotchaContext(parsed.data.gotchaContext) } : {}),
  };
}

/** Schema for the review result envelope without strict finding validation.
 *  Individual findings are validated separately for partial recovery. */
const reviewResultEnvelopeSchema = z.object({
  summary: z.string().min(1, 'Summary is required'),
  walkthroughSummary: z.string().min(1, 'Walkthrough summary must not be empty').optional(),
  riskSummary: z.string().min(1, 'Risk summary must not be empty').optional(),
  prComplexity: prComplexitySchema.optional(),
  findings: z.array(z.unknown()),
  outcome: z.enum(reviewOutcomes),
  diagnostics: reviewDiagnosticsSchema.optional(),
});

export function parseReviewResult(input: unknown): ReviewResult {
  const parsed = reviewResultEnvelopeSchema.safeParse(input);

  if (!parsed.success) {
    throw new ReviewSchemaError(
      'REVIEW_RESULT_INVALID',
      'Review result failed validation',
      formatIssues(parsed.error.issues),
    );
  }

  const validFindings: ReviewResult['findings'][number][] = [];
  const warnings: string[] = [];

  for (let i = 0; i < parsed.data.findings.length; i++) {
    const findingResult = reviewFindingSchema.safeParse(parsed.data.findings[i]);

    if (findingResult.success) {
      const finding = findingResult.data;
      validFindings.push({
        path: finding.path,
        line: finding.line,
        severity: finding.severity,
        title: finding.title,
        body: finding.body,
        ...(finding.confidence ? { confidence: finding.confidence } : {}),
        ...(finding.suggestion ? { suggestion: finding.suggestion } : {}),
        ...(finding.reproductionSteps ? { reproductionSteps: finding.reproductionSteps } : {}),
        ...(finding.owaspCategory ? { owaspCategory: finding.owaspCategory } : {}),
        ...(finding.cweId ? { cweId: finding.cweId } : {}),
      });
    } else {
      const issues = findingResult.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
      warnings.push(`Dropped invalid finding at index ${i}: ${issues}`);
    }
  }

  const baseDiagnostics = parsed.data.diagnostics
    ? normalizeReviewDiagnostics(parsed.data.diagnostics)
    : undefined;

  const diagnosticsWithWarnings = warnings.length > 0
    ? {
        ...(baseDiagnostics ?? {}),
        warnings: [...(baseDiagnostics?.warnings ?? []), ...warnings],
      }
    : baseDiagnostics;

  // Normalize provider output while preserving explicit failure outcomes for callers.
  let normalizedOutcome = parsed.data.outcome;
  let normalizedFindings = validFindings;

  if (normalizedOutcome === 'success' && normalizedFindings.length === 0) {
    normalizedOutcome = 'neutral';
  }

  return {
    summary: parsed.data.summary,
    ...(parsed.data.walkthroughSummary ? { walkthroughSummary: parsed.data.walkthroughSummary } : {}),
    ...(parsed.data.riskSummary ? { riskSummary: parsed.data.riskSummary } : {}),
    findings: normalizedFindings,
    outcome: normalizedOutcome,
    ...(parsed.data.prComplexity ? { prComplexity: parsed.data.prComplexity } : {}),
    ...(diagnosticsWithWarnings ? { diagnostics: diagnosticsWithWarnings } : {}),
  };
}
