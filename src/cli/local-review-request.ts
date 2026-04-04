import { isRepoPathIncluded } from '../config/repo-config.js';
import { loadLocalRepoReviewConfig } from '../config/local-repo-config.js';
import { loadLocalReviewMemory } from '../review/review-memory.js';
import { selectReviewMemoryContext } from '../review/review-memory-retrieval.js';
import { parseReviewRequest } from '../review/schema.js';
import type { ReviewRequest } from '../review/review-engine.js';
import { collectLocalGitDiff, type LocalDiffTarget } from './git-diff.js';

const MAX_DIFF_LINES = 4_000;
const MAX_CHANGED_FILES = 100;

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
  const maxFiles = repoConfig?.limits?.maxFiles ?? MAX_CHANGED_FILES;
  const maxDiffLines = repoConfig?.limits?.maxDiffLines ?? MAX_DIFF_LINES;
  const truncatedDiff = truncateDiff(collected.diff, maxDiffLines);
  const selectedMemoryContext = memoryContext
    ? selectReviewMemoryContext({
        memoryContext,
        activeHeadSha: collected.headSha,
        files: filteredFiles,
        diff: truncatedDiff,
      })
    : undefined;

  return parseReviewRequest({
    repository: collected.repository,
    pullRequestNumber: 1,
    headSha: collected.headSha,
    title: collected.title,
    body: collected.body,
    diff: truncatedDiff,
    files: filteredFiles.slice(0, maxFiles),
    ...(repoConfig ? { reviewPolicy: repoConfig } : {}),
    ...(selectedMemoryContext ? { memoryContext: selectedMemoryContext } : {}),
  });
}

function truncateDiff(diff: string, maxLines: number): string {
  return diff.split('\n').slice(0, maxLines).join('\n');
}
