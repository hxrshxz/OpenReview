import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isRepoPathIncluded } from '../config/repo-config.js';
import { loadLocalRepoReviewConfig } from '../config/local-repo-config.js';
import { loadLocalReviewMemory } from '../review/review-memory.js';
import { selectReviewMemoryContext } from '../review/review-memory-retrieval.js';
import { parseReviewRequest } from '../review/schema.js';
import type { ReviewRequest } from '../review/review-engine.js';
import { collectLocalGitDiff, type LocalDiffTarget } from './git-diff.js';
import { truncateDiff } from '../shared/diff-utils.js';
import { filterDiffSections, getDefaultExclusionDecision } from '../shared/file-filters.js';
import { assemblePromptRules } from '../review/prompt-rules.js';
import { parseDiffHunks } from '../shared/diff-hunks.js';
import { buildChangedLinesImpactSlices } from '../shared/impact-slicing.js';
import { buildImpactContextFromSlices } from '../shared/impact-context.js';
import type { GovernedMemoryContext, ImpactContext } from '../review/contracts.js';
import { assembleGovernedMemoryContextFromData } from '../review/review-governed-memory.js';

const MAX_DIFF_LINES = 4_000;
const MAX_CHANGED_FILES = 100;
const EMPTY_LOCAL_REVIEW_DIFF = 'No reviewable changes remain after applying local path filters.';

export async function buildLocalReviewRequest(input: {
  target: LocalDiffTarget;
  cwd?: string;
}): Promise<ReviewRequest> {
  const cwd = input.cwd ?? process.cwd();
  const [collected, repoConfig] = await Promise.all([
    collectLocalGitDiff(input.target, { cwd }),
    loadLocalRepoReviewConfig(cwd),
  ]);

  const memoryContext = await loadLocalReviewMemory({
    cwd,
    repository: collected.repository,
    headSha: collected.headSha,
  });

  const shouldIncludePath = (filePath: string) =>
    getDefaultExclusionDecision({ filePath }).include && isRepoPathIncluded(filePath, repoConfig);
  const filteredFiles = collected.files.filter((file) => shouldIncludePath(file.path));
  const filteredDiff = filterLocalReviewDiff(collected.diff, repoConfig);
  const maxFiles = repoConfig?.limits?.maxFiles ?? MAX_CHANGED_FILES;
  const maxDiffLines = repoConfig?.limits?.maxDiffLines ?? MAX_DIFF_LINES;
  const truncateResult = truncateDiff(
    filteredDiff.length > 0 ? filteredDiff : EMPTY_LOCAL_REVIEW_DIFF,
    maxDiffLines,
  );
  const selectedMemoryContext = memoryContext
    ? selectReviewMemoryContext({
        memoryContext,
        activeHeadSha: collected.headSha,
        files: filteredFiles,
        diff: truncateResult.diff,
      })
    : undefined;

  // Compute impact context from diff (graceful degradation on failure)
  const impactContext = await safeComputeLocalImpactContext(truncateResult.diff, cwd);

  // Assemble governed memory context from local sources (graceful degradation)
  const governedMemoryContext = safeAssembleLocalGovernedMemory(repoConfig);

  // Build learned rules from governed memory for prompt rules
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

  // Assemble prompt-rule packets from available sources
  const promptRules = assemblePromptRules({
    repoRules: repoConfig?.instructions ? [repoConfig.instructions] : undefined,
    learnedRules:
      learnedRulesFromGoverned && learnedRulesFromGoverned.length > 0
        ? learnedRulesFromGoverned
        : undefined,
  });

  const parsedRequest = parseReviewRequest({
    repository: collected.repository,
    pullRequestNumber: 1,
    headSha: collected.headSha,
    title: collected.title,
    body: collected.body,
    diff: truncateResult.diff,
    diffTruncated: truncateResult.truncated,
    files: filteredFiles.slice(0, maxFiles),
    ...(repoConfig ? { reviewPolicy: repoConfig } : {}),
    ...(selectedMemoryContext ? { memoryContext: selectedMemoryContext } : {}),
    ...(impactContext ? { impactContext } : {}),
    ...(promptRules.length > 0 ? { promptRules } : {}),
  });

  // Attach governed memory context after schema validation
  return governedMemoryContext ? { ...parsedRequest, governedMemoryContext } : parsedRequest;
}

function filterLocalReviewDiff(
  diff: string,
  repoConfig: Awaited<ReturnType<typeof loadLocalRepoReviewConfig>>,
): string {
  return filterDiffSections(
    diff,
    (filePath) =>
      getDefaultExclusionDecision({ filePath }).include && isRepoPathIncluded(filePath, repoConfig),
  );
}

/**
 * Safely assemble governed memory context for local/CLI mode.
 * In local mode there is no store, so we assemble from repo config instructions only.
 * Returns undefined if no meaningful context can be built — graceful degradation.
 */
function safeAssembleLocalGovernedMemory(
  repoConfig: Awaited<ReturnType<typeof loadLocalRepoReviewConfig>>,
): GovernedMemoryContext | undefined {
  try {
    const repoRules = repoConfig?.instructions ? [repoConfig.instructions] : undefined;
    if (!repoRules || repoRules.length === 0) return undefined;

    const context = assembleGovernedMemoryContextFromData({
      memories: [],
      suppressions: [],
      repoRules,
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
    // Governed memory assembly failed — continue without it
    return undefined;
  }
}

/**
 * Safely compute impact context from a diff string in local/CLI mode.
 * In local mode we can try to read file contents from disk for richer slicing.
 * Returns undefined on any failure — graceful degradation.
 */
async function safeComputeLocalImpactContext(
  diff: string,
  cwd: string,
): Promise<ImpactContext | undefined> {
  try {
    const parsedFiles = parseDiffHunks(diff);
    if (parsedFiles.length === 0) return undefined;

    // Try to load file contents from the working directory for tree-sitter slicing
    const fileContents = new Map<string, string>();
    for (const file of parsedFiles) {
      if (file.binary) continue;
      const relativePath = file.filePath.replace(/^b\//, '');
      try {
        const content = await readFile(resolve(cwd, relativePath), 'utf-8');
        fileContents.set(file.filePath, content);
        fileContents.set(relativePath, content);
      } catch {
        // File not readable — skip, fallback slices will be used
      }
    }

    const slices = await buildChangedLinesImpactSlices(parsedFiles, fileContents);
    return buildImpactContextFromSlices(slices);
  } catch {
    // Impact computation failed — degrade gracefully
    return undefined;
  }
}
