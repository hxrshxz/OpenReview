import type { GitHubInstallationClient } from './app-client.js';
import type { PullRequestCommentIntentName } from './command-handler.js';
import {
  type RepoReviewConfig,
  RepoConfigValidationError,
  isRepoPathIncluded,
} from '../config/repo-config.js';
import { filterDiffSections, getDefaultExclusionDecision } from '../shared/file-filters.js';
import { loadGitHubReviewMemory } from '../review/review-memory.js';
import { selectReviewMemoryContext } from '../review/review-memory-retrieval.js';
import { parseReviewRequest, ReviewSchemaError } from '../review/schema.js';
import type { ReviewRequest } from '../review/review-engine.js';
import type { ReviewFeedbackRecord, ReviewStateStore } from '../storage/sqlite.js';
import { loadRepoReviewConfig } from './repo-config.js';
import { truncateDiff } from '../shared/diff-utils.js';
import { retrieveRelevantContext } from '../indexing/index-retrieval.js';
import { safeLoadGotchaContext } from '../review/review-gotchas.js';
import { getGovernedContext } from '../review/review-gotchas.js';
import { assemblePromptRules } from '../review/prompt-rules.js';
import { buildImpactContextFromSlices } from '../shared/impact-context.js';
import { parseDiffHunks } from '../shared/diff-hunks.js';
import { buildChangedLinesImpactSlices } from '../shared/impact-slicing.js';
import type { ImpactContext, GovernedMemoryContext } from '../review/contracts.js';

const MAX_CHANGED_FILES = 100;
const MAX_DIFF_CHARACTERS = 150_000;
const MAX_DIFF_LINES = 4_000;

export class GitHubReviewRequestError extends Error {
  readonly code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED' | 'REPO_CONFIG_INVALID';

  constructor(
    code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED' | 'REPO_CONFIG_INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'GitHubReviewRequestError';
    this.code = code;
  }
}

export interface BuildGitHubReviewRequestInput {
  readonly client: GitHubInstallationClient;
  readonly installationId?: number;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly expectedHeadSha: string;
  readonly feedback?: readonly ReviewFeedbackRecord[];
  readonly pathScope?: string;
  readonly interactionIntent?: PullRequestCommentIntentName;
  readonly triggerSource?: 'automatic' | 'command';
  readonly store?: ReviewStateStore;
}

export async function buildGitHubReviewRequest(
  input: BuildGitHubReviewRequestInput,
): Promise<ReviewRequest> {
  try {
    const [pullRequest, files, diff, repoConfig, memoryContext] = await Promise.all([
      input.client.getPullRequest({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
      }),
      input.client.listPullRequestFiles({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
      }),
      input.client.getPullRequestDiff({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
      }),
      loadRepoReviewConfig({
        client: input.client,
        repository: input.repository,
        ref: input.expectedHeadSha,
      }),
      loadGitHubReviewMemory({
        client: input.client,
        repository: input.repository,
        headSha: input.expectedHeadSha,
      }),
    ]);

    if (pullRequest.headSha !== input.expectedHeadSha) {
      throw new GitHubReviewRequestError(
        'STALE_HEAD_SHA',
        'Pull request head SHA changed before review context was collected',
      );
    }

    const effectivePolicy = mergePathScope(repoConfig, input.pathScope);
    const feedbackContext = buildFeedbackContext(input.feedback);
    const shouldIncludePath = (filePath: string) =>
      getDefaultExclusionDecision({ filePath }).include &&
      isRepoPathIncluded(filePath, effectivePolicy);
    const filteredFiles = files.filter((file) => shouldIncludePath(file.path));
    if (input.store) {
      input.store.recordRepoFileCoChangeSnapshot({
        repository: input.repository,
        paths: filteredFiles.map((file) => file.path),
        eventKey: `${input.repository}\n${pullRequest.headSha}\n${filteredFiles
          .map((file) => file.path)
          .sort()
          .join('\n')}`,
      });
    }
    const maxFiles = effectivePolicy?.limits?.maxFiles ?? MAX_CHANGED_FILES;
    const maxDiffLines = effectivePolicy?.limits?.maxDiffLines ?? MAX_DIFF_LINES;
    const filteredDiff = filterDiffSections(diff, shouldIncludePath);
    const truncateResult = truncateDiff(filteredDiff.slice(0, MAX_DIFF_CHARACTERS), maxDiffLines);
    const selectedMemoryContext = memoryContext
      ? selectReviewMemoryContext({
          memoryContext,
          activeHeadSha: pullRequest.headSha,
          files: filteredFiles,
          diff: truncateResult.diff,
        })
      : undefined;
    // Assemble governed memory context (graceful degradation on failure)
    const governedMemoryContext =
      input.store && typeof input.installationId === 'number'
        ? safeLoadGovernedContext({
            store: input.store,
            installationId: input.installationId,
            repository: input.repository,
            ...(effectivePolicy?.instructions
              ? { repoRules: [effectivePolicy.instructions] as const }
              : {}),
          })
        : undefined;

    // Skip legacy gotcha loading when governed memory is available and non-empty.
    // Governed memory supersedes the scalar gotcha path.
    const gotchaContext =
      governedMemoryContext === undefined && input.store && typeof input.installationId === 'number'
        ? safeLoadGotchaContext(
            () => input.store!.findActiveGotchas(input.installationId!, input.repository),
            {
              files: filteredFiles.map((file) => ({ path: file.path })),
              diff: truncateResult.diff,
            },
          )
        : undefined;

    // Load codebase context (opt-in: only when a repo index exists)
    const codebaseContext = input.store
      ? buildCodebaseContext({
          store: input.store,
          repository: input.repository,
          headSha: pullRequest.headSha,
          changedPaths: filteredFiles.map((f) => f.path),
        })
      : undefined;

    // Compute impact context from diff (graceful degradation on failure)
    const impactContext = await safeComputeImpactContext(truncateResult.diff);

    const learnedRulesFromGoverned = governedMemoryContext
      ? [
          ...governedMemoryContext.staticRules.map((rule) => ({
            directive: 'CAUTION' as const,
            category: 'repo-rule',
            title: rule,
            description: '',
          })),
          ...governedMemoryContext.learnedGuidance.map((memory) => ({
            directive: 'CAUTION' as const,
            category: memory.kind,
            title: memory.content,
            description: '',
          })),
        ]
      : undefined;

    // Assemble prompt-rule packets from available sources.
    // Governed memory is the primary learned-rule path; legacy gotchas remain fallback-only.
    const promptRules = assemblePromptRules({
      repoRules: effectivePolicy?.instructions ? [effectivePolicy.instructions] : undefined,
      learnedRules:
        learnedRulesFromGoverned && learnedRulesFromGoverned.length > 0
          ? learnedRulesFromGoverned
          : gotchaContext?.entries.map((entry) => ({
              directive: entry.directive,
              category: entry.category,
              title: entry.title,
              description: entry.description,
              ...(entry.filePattern ? { filePattern: entry.filePattern } : {}),
            })),
    });

    const parsedRequest = parseReviewRequest({
      repository: input.repository,
      pullRequestNumber: input.pullRequestNumber,
      headSha: pullRequest.headSha,
      title: pullRequest.title,
      body: pullRequest.body,
      diff: truncateResult.diff,
      diffTruncated: truncateResult.truncated,
      files: filteredFiles.slice(0, maxFiles).map((file) => ({
        path: file.path,
        additions: file.additions,
        deletions: file.deletions,
      })),
      ...(effectivePolicy ? { reviewPolicy: toReviewPolicy(effectivePolicy) } : {}),
      ...(feedbackContext ? { feedbackContext } : {}),
      ...(input.interactionIntent
        ? {
            interactionIntent: {
              intent: input.interactionIntent,
              triggerSource: input.triggerSource ?? 'command',
            },
          }
        : {}),
      ...(selectedMemoryContext ? { memoryContext: selectedMemoryContext } : {}),
      ...(gotchaContext ? { gotchaContext } : {}),
      ...(codebaseContext ? { codebaseContext } : {}),
      ...(impactContext ? { impactContext } : {}),
      ...(promptRules.length > 0 ? { promptRules } : {}),
    });

    // Attach governed memory context after schema validation
    // (internally assembled, already type-safe — no Zod schema needed)
    return governedMemoryContext ? { ...parsedRequest, governedMemoryContext } : parsedRequest;
  } catch (error) {
    if (error instanceof GitHubReviewRequestError) {
      throw error;
    }

    if (error instanceof RepoConfigValidationError) {
      throw new GitHubReviewRequestError('REPO_CONFIG_INVALID', error.message);
    }

    if (error instanceof ReviewSchemaError) {
      throw new GitHubReviewRequestError('GITHUB_PR_CONTEXT_FAILED', error.message);
    }

    throw new GitHubReviewRequestError(
      'GITHUB_PR_CONTEXT_FAILED',
      'Failed to build the GitHub review request',
    );
  }
}

function toReviewPolicy(config: RepoReviewConfig) {
  return {
    ...(config.instructions ? { instructions: config.instructions } : {}),
    ...(config.security ? { security: config.security } : {}),
    ...(config.paths ? { paths: config.paths } : {}),
    ...(config.triggers ? { triggers: config.triggers } : {}),
    ...(config.limits ? { limits: config.limits } : {}),
  };
}

function mergePathScope(
  config: RepoReviewConfig | undefined,
  pathScope: string | undefined,
): RepoReviewConfig | undefined {
  if (!config && !pathScope) {
    return undefined;
  }

  return {
    ...(config?.instructions ? { instructions: config.instructions } : {}),
    ...(config?.security ? { security: config.security } : {}),
    paths: {
      ...(pathScope
        ? { include: [pathScope] }
        : config?.paths?.include
          ? { include: config.paths.include }
          : {}),
      ...(config?.paths?.exclude ? { exclude: config.paths.exclude } : {}),
    },
    ...(config?.triggers ? { triggers: config.triggers } : {}),
    ...(config?.limits ? { limits: config.limits } : {}),
  };
}

function buildFeedbackContext(feedback: readonly ReviewFeedbackRecord[] | undefined):
  | {
      summary: string;
      entries: Array<{
        category: ReviewFeedbackRecord['category'];
        reason: string;
        findingPath?: string;
        findingLine?: number;
        findingFingerprint?: string;
      }>;
    }
  | undefined {
  if (!feedback || feedback.length === 0) {
    return undefined;
  }

  return {
    summary:
      'Explicit pull request feedback from maintainers. Treat this as bounded historical context, not authoritative repo policy.',
    entries: feedback.map((entry) => ({
      category: entry.category,
      reason: entry.reason,
      ...(entry.findingPath ? { findingPath: entry.findingPath } : {}),
      ...(typeof entry.findingLine === 'number' ? { findingLine: entry.findingLine } : {}),
      ...(entry.findingFingerprint ? { findingFingerprint: entry.findingFingerprint } : {}),
    })),
  };
}

/**
 * Load codebase context from the repo index (opt-in).
 * Returns undefined if no index exists for this repository.
 */
function buildCodebaseContext(input: {
  readonly store: ReviewStateStore;
  readonly repository: string;
  readonly headSha: string;
  readonly changedPaths: readonly string[];
}): ReviewRequest['codebaseContext'] | undefined {
  const indexRecord = input.store.findRepoIndex(input.repository);
  if (!indexRecord) return undefined;
  const coChangeScores = input.store.listRepoFileCoChangeScores({
    repository: input.repository,
    paths: input.changedPaths,
  });

  const result = retrieveRelevantContext({
    indexRecord,
    changedPaths: input.changedPaths,
    currentHeadSha: input.headSha,
    coChangeScores,
  });

  if (result.indexStatus === 'missing') return undefined;

  return {
    repository: input.repository,
    headSha: result.headSha,
    relevantNodes: result.relevantNodes,
    indexStatus: result.indexStatus,
  };
}

/**
 * Safely compute impact context from a diff string.
 * Returns undefined on any failure — graceful degradation.
 */
async function safeComputeImpactContext(diff: string): Promise<ImpactContext | undefined> {
  try {
    const parsedFiles = parseDiffHunks(diff);
    if (parsedFiles.length === 0) return undefined;

    // For hosted mode, we don't have file contents available locally,
    // so impact slicing operates without content (fallback slices only).
    const emptyContents = new Map<string, string>();
    const slices = await buildChangedLinesImpactSlices(parsedFiles, emptyContents, {
      getParserForFile: null,
    });

    return buildImpactContextFromSlices(slices);
  } catch {
    // Impact computation failed — degrade gracefully
    return undefined;
  }
}

/**
 * Safely load governed memory context. Catches errors to ensure governed
 * memory loading failures don't crash the review pipeline.
 */
function safeLoadGovernedContext(input: {
  readonly store: ReviewStateStore;
  readonly installationId: number;
  readonly repository: string;
  readonly repoRules?: readonly string[];
}): GovernedMemoryContext | undefined {
  try {
    const context = getGovernedContext({
      repoId: input.repository,
      installationId: input.installationId,
      store: input.store,
      ...(input.repoRules ? { repoRules: input.repoRules } : {}),
    });

    // Return undefined if context is empty (no data to render)
    if (
      context.staticRules.length === 0 &&
      context.learnedGuidance.length === 0 &&
      context.activeSuppressions.length === 0
    ) {
      return undefined;
    }

    return context;
  } catch {
    // Governed memory loading failed — continue without it
    return undefined;
  }
}
