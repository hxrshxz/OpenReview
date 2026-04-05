import { isRepoPathIncluded } from '../config/repo-config.js';
import { loadLocalRepoReviewConfig } from '../config/local-repo-config.js';
import { loadLocalReviewMemory } from '../review/review-memory.js';
import { selectReviewMemoryContext } from '../review/review-memory-retrieval.js';
import { parseReviewRequest } from '../review/schema.js';
import type { ReviewRequest } from '../review/review-engine.js';
import { collectLocalGitDiff, type LocalDiffTarget } from './git-diff.js';
import { truncateDiff } from '../shared/diff-utils.js';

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

  const filteredFiles = collected.files.filter((file) => isRepoPathIncluded(file.path, repoConfig));
  const filteredDiff = filterLocalReviewDiff(collected.diff, repoConfig);
  const maxFiles = repoConfig?.limits?.maxFiles ?? MAX_CHANGED_FILES;
  const maxDiffLines = repoConfig?.limits?.maxDiffLines ?? MAX_DIFF_LINES;
  const truncateResult = truncateDiff(filteredDiff.length > 0 ? filteredDiff : EMPTY_LOCAL_REVIEW_DIFF, maxDiffLines);
  const selectedMemoryContext = memoryContext
    ? selectReviewMemoryContext({
        memoryContext,
        activeHeadSha: collected.headSha,
        files: filteredFiles,
        diff: truncateResult.diff,
      })
    : undefined;

  return parseReviewRequest({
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
  });
}

function filterLocalReviewDiff(diff: string, repoConfig: Awaited<ReturnType<typeof loadLocalRepoReviewConfig>>): string {
  const sections = diff.split(/^diff --git /m);
  if (sections.length <= 1) {
    return diff;
  }

  const filteredSections = sections
    .slice(1)
    .map((section) => `diff --git ${section}`)
    .filter((section) => {
      const match = /^diff --git a\/.+ b\/(.+)$/m.exec(section);
      return match?.[1] ? isRepoPathIncluded(match[1], repoConfig) : true;
    });

  return filteredSections.join('\n');
}
