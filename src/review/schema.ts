import { z } from 'zod';

import {
  reviewOutcomes,
  type ReviewModelResult,
  type ReviewRequest,
  type ReviewResult,
} from './contracts.js';
import {
  reviewModelResultSchema,
  reviewDiagnosticsSchema,
  reviewFindingSchema,
  reviewRuntimeResultSchema,
  reviewUsageSchema,
} from './output-contract.js';
export {
  reviewModelResultSchema,
  prComplexitySchema,
  reviewDiagnosticsSchema,
  reviewFindingSchema,
  reviewResultSchema,
  reviewRuntimeResultSchema,
  reviewUsageSchema,
} from './output-contract.js';

const reviewRequestFileSchema = z.object({
  path: z.string().min(1, 'File path is required'),
  additions: z.number().int().nonnegative().optional(),
  deletions: z.number().int().nonnegative().optional(),
});

const reviewRequestPolicySchema = z.object({
  instructions: z.string().min(1).optional(),
  security: z
    .object({
      mode: z.enum(['standard', 'security']).optional(),
    })
    .optional(),
  paths: z
    .object({
      include: z.array(z.string().min(1)).optional(),
      exclude: z.array(z.string().min(1)).optional(),
    })
    .optional(),
  triggers: z
    .object({
      automatic: z.boolean().optional(),
      commands: z.boolean().optional(),
    })
    .optional(),
  limits: z
    .object({
      maxFiles: z.number().int().positive().optional(),
      maxDiffLines: z.number().int().positive().optional(),
      maxComments: z.number().int().positive().optional(),
    })
    .optional(),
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
  diagnostics: z
    .object({
      candidateCount: z.number().int().nonnegative(),
      sourceCount: z.number().int().nonnegative(),
      selectionStatus: z.enum(['hit', 'miss', 'stale']).optional(),
      selectedSourceCount: z.number().int().nonnegative().optional(),
      selectedPaths: z.array(z.string().min(1)).optional(),
      reason: z.string().min(1).optional(),
      activeHeadSha: z.string().min(1).optional(),
    })
    .optional(),
});

const repoIndexNodeBaseSchema = z.object({
  path: z.string().min(1, 'Index node path is required'),
  type: z.enum(['directory', 'file', 'symbol']),
  summary: z.string().min(1).optional(),
  imports: z.array(z.string().min(1)).optional(),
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
  gotchaContext: z
    .object({
      entries: z.array(
        z.object({
          directive: z.enum(['SUPPRESS', 'CAUTION', 'CONVENTION']),
          category: z.string().min(1),
          title: z.string().min(1),
          description: z.string().min(1),
          filePattern: z.string().min(1).optional(),
        }),
      ),
    })
    .optional(),
  impactContext: z
    .object({
      slices: z.array(
        z.object({
          path: z.string().min(1),
          anchor: z.string().min(1).optional(),
          callees: z.array(z.string()),
          callers: z.array(z.string()),
          types: z.array(z.string()),
        }),
      ),
      affectedModules: z.array(z.string()),
      dependencyChains: z.array(z.string()),
    })
    .optional(),
  promptRules: z
    .array(
      z.object({
        source: z.enum([
          'static_repo_rule',
          'learned_preference',
          'session_context',
          'task_context',
        ]),
        precedence: z.number(),
        content: z.string().min(1),
        scope: z.string().min(1).optional(),
        confidence: z.number().min(0).max(1).optional(),
      }),
    )
    .optional(),
});

export interface ReviewSchemaIssue {
  path: string;
  message: string;
}

export class ReviewSchemaError extends Error {
  readonly code: 'REVIEW_REQUEST_INVALID' | 'REVIEW_RESULT_INVALID';
  readonly issues: ReviewSchemaIssue[];

  constructor(
    code: 'REVIEW_REQUEST_INVALID' | 'REVIEW_RESULT_INVALID',
    message: string,
    issues: ReviewSchemaIssue[],
  ) {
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
            ...(typeof policy.triggers.automatic === 'boolean'
              ? { automatic: policy.triggers.automatic }
              : {}),
            ...(typeof policy.triggers.commands === 'boolean'
              ? { commands: policy.triggers.commands }
              : {}),
          },
        }
      : {}),
    ...(policy.limits
      ? {
          limits: {
            ...(typeof policy.limits.maxFiles === 'number'
              ? { maxFiles: policy.limits.maxFiles }
              : {}),
            ...(typeof policy.limits.maxDiffLines === 'number'
              ? { maxDiffLines: policy.limits.maxDiffLines }
              : {}),
            ...(typeof policy.limits.maxComments === 'number'
              ? { maxComments: policy.limits.maxComments }
              : {}),
          },
        }
      : {}),
  };
}

function normalizeReviewFeedbackContext(
  feedbackContext: z.output<typeof reviewFeedbackContextSchema>,
) {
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
            ...(memoryContext.diagnostics.selectionStatus
              ? { selectionStatus: memoryContext.diagnostics.selectionStatus }
              : {}),
            ...(typeof memoryContext.diagnostics.selectedSourceCount === 'number'
              ? { selectedSourceCount: memoryContext.diagnostics.selectedSourceCount }
              : {}),
            ...(memoryContext.diagnostics.selectedPaths
              ? { selectedPaths: memoryContext.diagnostics.selectedPaths }
              : {}),
            ...(memoryContext.diagnostics.reason
              ? { reason: memoryContext.diagnostics.reason }
              : {}),
            ...(memoryContext.diagnostics.activeHeadSha
              ? { activeHeadSha: memoryContext.diagnostics.activeHeadSha }
              : {}),
          },
        }
      : {}),
  };
}

function normalizeReviewUsage(usage: z.output<typeof reviewUsageSchema>) {
  return {
    ...(typeof usage.promptTokens === 'number' ? { promptTokens: usage.promptTokens } : {}),
    ...(typeof usage.completionTokens === 'number'
      ? { completionTokens: usage.completionTokens }
      : {}),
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

function stripUndefinedFields<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as unknown as T;
}

function normalizeParsedFinding(
  finding: z.output<typeof reviewFindingSchema>,
): ReviewResult['findings'][number] {
  return stripUndefinedFields(finding) as ReviewResult['findings'][number];
}

function normalizeRepoIndexNode(node: RepoIndexNodeInput): {
  path: string;
  type: 'directory' | 'file' | 'symbol';
  summary?: string;
  imports?: string[];
  children?: { path: string; type: 'directory' | 'file' | 'symbol'; summary?: string }[];
} {
  return {
    path: node.path,
    type: node.type,
    ...(node.summary ? { summary: node.summary } : {}),
    ...(node.imports ? { imports: [...node.imports] } : {}),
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

function normalizeGotchaContext(context: {
  entries: Array<{
    directive: 'SUPPRESS' | 'CAUTION' | 'CONVENTION';
    category: string;
    title: string;
    description: string;
    filePattern?: string | undefined;
  }>;
}) {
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
    ...(parsed.data.reviewPolicy
      ? { reviewPolicy: normalizeReviewRequestPolicy(parsed.data.reviewPolicy) }
      : {}),
    ...(parsed.data.feedbackContext
      ? { feedbackContext: normalizeReviewFeedbackContext(parsed.data.feedbackContext) }
      : {}),
    ...(parsed.data.interactionIntent
      ? { interactionIntent: normalizeReviewInteractionIntent(parsed.data.interactionIntent) }
      : {}),
    ...(parsed.data.memoryContext
      ? { memoryContext: normalizeReviewMemoryContext(parsed.data.memoryContext) }
      : {}),
    ...(parsed.data.codebaseContext
      ? { codebaseContext: normalizeCodebaseContext(parsed.data.codebaseContext) }
      : {}),
    ...(parsed.data.gotchaContext
      ? { gotchaContext: normalizeGotchaContext(parsed.data.gotchaContext) }
      : {}),
    ...(parsed.data.impactContext ? { impactContext: parsed.data.impactContext } : {}),
    ...(parsed.data.promptRules ? { promptRules: parsed.data.promptRules } : {}),
  };
}

/** Schema for the review result envelope without strict finding validation.
 *  Individual findings are validated separately for partial recovery. */
const reviewResultEnvelopeSchema = z.object({
  summary: reviewModelResultSchema.shape.summary,
  walkthroughSummary: reviewModelResultSchema.shape.walkthroughSummary,
  riskSummary: reviewModelResultSchema.shape.riskSummary,
  prComplexity: reviewModelResultSchema.shape.prComplexity,
  findings: z.array(z.unknown()),
  outcome: z.enum(reviewOutcomes),
  diagnostics: reviewRuntimeResultSchema.shape.diagnostics,
});

const modelReviewResultEnvelopeSchema = reviewResultEnvelopeSchema.extend({
  outcome: reviewModelResultSchema.shape.outcome,
});

function parseReviewResultEnvelope(input: unknown) {
  const candidate =
    input && typeof input === 'object' && !Array.isArray(input)
      ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'diagnostics'))
      : input;
  const parsed = reviewResultEnvelopeSchema.safeParse(candidate);

  if (!parsed.success) {
    throw new ReviewSchemaError(
      'REVIEW_RESULT_INVALID',
      'Review result failed validation',
      formatIssues(parsed.error.issues),
    );
  }

  return parsed.data;
}

function getOutcome(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return undefined;
  }

  return (input as { outcome?: unknown }).outcome;
}

function normalizeParsedReviewResult(
  parsed: z.output<typeof reviewResultEnvelopeSchema>,
  trustedDiagnostics?: z.output<typeof reviewDiagnosticsSchema>,
): ReviewResult {
  const validFindings: ReviewResult['findings'][number][] = [];
  const warnings: string[] = [];

  for (let i = 0; i < parsed.findings.length; i++) {
    const findingResult = reviewFindingSchema.safeParse(parsed.findings[i]);

    if (findingResult.success) {
      validFindings.push(normalizeParsedFinding(findingResult.data));
    } else {
      const issues = findingResult.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      warnings.push(`Dropped invalid finding at index ${i}: ${issues}`);
    }
  }

  const baseDiagnostics = trustedDiagnostics
    ? normalizeReviewDiagnostics(trustedDiagnostics)
    : undefined;

  const diagnosticsWithWarnings =
    warnings.length > 0
      ? {
          ...(baseDiagnostics ?? {}),
          warnings: [...(baseDiagnostics?.warnings ?? []), ...warnings],
        }
      : baseDiagnostics;

  let normalizedOutcome = parsed.outcome;
  const normalizedFindings = validFindings;

  if (normalizedOutcome === 'failure') {
    normalizedOutcome = 'failure';
  } else if (normalizedFindings.length === 0) {
    normalizedOutcome = 'neutral';
  } else {
    normalizedOutcome = 'success';
  }

  return {
    summary: parsed.summary,
    ...(parsed.walkthroughSummary ? { walkthroughSummary: parsed.walkthroughSummary } : {}),
    ...(parsed.riskSummary ? { riskSummary: parsed.riskSummary } : {}),
    findings: normalizedFindings,
    outcome: normalizedOutcome,
    ...(parsed.prComplexity ? { prComplexity: parsed.prComplexity } : {}),
    ...(diagnosticsWithWarnings ? { diagnostics: diagnosticsWithWarnings } : {}),
  };
}

export function parseModelReviewResult(input: unknown): ReviewModelResult {
  const candidate =
    input && typeof input === 'object' && !Array.isArray(input)
      ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'diagnostics'))
      : input;

  if (getOutcome(candidate) === 'failure') {
    throw new ReviewSchemaError('REVIEW_RESULT_INVALID', 'Review result failed validation', [
      {
        path: 'outcome',
        message: 'Model-authored failure outcome is not part of the canonical review contract',
      },
    ]);
  }

  const parsed = modelReviewResultEnvelopeSchema.safeParse(candidate);

  if (!parsed.success) {
    throw new ReviewSchemaError(
      'REVIEW_RESULT_INVALID',
      'Review result failed validation',
      formatIssues(parsed.error.issues),
    );
  }

  return normalizeParsedReviewResult(parsed.data) as ReviewModelResult;
}

export function parseReviewResult(
  input: unknown,
  trustedDiagnostics?: z.output<typeof reviewDiagnosticsSchema>,
): ReviewResult {
  return normalizeParsedReviewResult(parseReviewResultEnvelope(input), trustedDiagnostics);
}
