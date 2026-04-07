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

/** File patterns excluded by default — lock files, generated artifacts, binary assets */
const DEFAULT_EXCLUDED_PATTERNS: readonly string[] = [
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'Gemfile.lock',
  'Cargo.lock',
  'poetry.lock',
  'composer.lock',
  'go.sum',
  '*.min.js',
  '*.min.css',
  '*.map',
  '*.snap',
  '*.svg',
  '*.png',
  '*.jpg',
  '*.jpeg',
  '*.gif',
  '*.ico',
  '*.webp',
  '*.woff',
  '*.woff2',
  '*.ttf',
  '*.eot',
  '*.mp3',
  '*.mp4',
  '*.pdf',
  '*.zip',
  '*.tar.gz',
  '*.tgz',
  '*.generated.*',
  '*.pb.go',
  '*.pb.ts',
];

function isDefaultExcluded(filePath: string): boolean {
  const basename = filePath.split('/').pop() ?? filePath;
  return DEFAULT_EXCLUDED_PATTERNS.some(pattern => {
    if (pattern.startsWith('*') && pattern.includes('.', 1)) {
      // Glob-like extension match: *.min.js, *.map, etc.
      const suffix = pattern.slice(1); // e.g., '.min.js'
      return basename.endsWith(suffix);
    }
    // Exact basename match: package-lock.json, yarn.lock, etc.
    return basename === pattern;
  });
}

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

  const filteredFiles = collected.files.filter(
    (file) => !isDefaultExcluded(file.path) && isRepoPathIncluded(file.path, repoConfig),
  );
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
      if (!match?.[1]) return true;
      return !isDefaultExcluded(match[1]) && isRepoPathIncluded(match[1], repoConfig);
    });

  return filteredSections.join('\n');
}
