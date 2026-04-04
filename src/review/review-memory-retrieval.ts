import type { ReviewMemoryContext, ReviewMemorySource, ReviewRequestFile } from './contracts.js';

const MAX_SELECTED_SOURCES = 2;
const STOP_WORDS = new Set([
  'const',
  'return',
  'function',
  'export',
  'from',
  'with',
  'this',
  'that',
  'diff',
  'line',
  'file',
  'pull',
  'request',
  'body',
  'path',
]);

export function selectReviewMemoryContext(input: {
  memoryContext: ReviewMemoryContext;
  activeHeadSha: string;
  files?: readonly ReviewRequestFile[];
  diff: string;
}): ReviewMemoryContext {
  if (input.memoryContext.headSha !== input.activeHeadSha) {
    return {
      ...input.memoryContext,
      selectedSources: [],
      diagnostics: {
        ...(input.memoryContext.diagnostics ?? { candidateCount: input.memoryContext.sources.length, sourceCount: input.memoryContext.sources.length }),
        selectionStatus: 'stale',
        selectedSourceCount: 0,
        selectedPaths: [],
        reason: 'Memory head SHA does not match the active review head SHA.',
        activeHeadSha: input.activeHeadSha,
      },
    };
  }

  const queryTokens = collectQueryTokens(input.files, input.diff);
  const ranked = input.memoryContext.sources
    .map((source, index) => ({
      source,
      index,
      score: scoreSource(source, queryTokens),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, MAX_SELECTED_SOURCES)
    .map((entry) => entry.source);

  if (ranked.length === 0) {
    return {
      ...input.memoryContext,
      selectedSources: [],
      diagnostics: {
        ...(input.memoryContext.diagnostics ?? { candidateCount: input.memoryContext.sources.length, sourceCount: input.memoryContext.sources.length }),
        selectionStatus: 'miss',
        selectedSourceCount: 0,
        selectedPaths: [],
        reason: 'No bounded repo-memory source matched the current diff or changed files.',
        activeHeadSha: input.activeHeadSha,
      },
    };
  }

  return {
    ...input.memoryContext,
    selectedSources: ranked,
    diagnostics: {
      ...(input.memoryContext.diagnostics ?? { candidateCount: input.memoryContext.sources.length, sourceCount: input.memoryContext.sources.length }),
      selectionStatus: 'hit',
      selectedSourceCount: ranked.length,
      selectedPaths: ranked.map((source) => source.path),
      reason: 'Selected by deterministic keyword overlap with the current review context.',
      activeHeadSha: input.activeHeadSha,
    },
  };
}

function collectQueryTokens(files: readonly ReviewRequestFile[] | undefined, diff: string): Set<string> {
  const values = [
    ...(files?.map((file) => file.path) ?? []),
    diff,
  ];

  const tokens = new Set<string>();
  for (const value of values) {
    for (const token of tokenize(value)) {
      tokens.add(token);
    }
  }

  return tokens;
}

function scoreSource(source: ReviewMemorySource, queryTokens: Set<string>): number {
  const sourceTokens = new Set(tokenize([source.path, source.title, source.excerpt].join(' ')));
  let score = 0;

  for (const token of queryTokens) {
    if (sourceTokens.has(token)) {
      score += 1;
    }
  }

  return score;
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((token) => token.length >= 4 && !STOP_WORDS.has(token));
}
