import type { ReviewMemoryContext, ReviewMemorySource, ReviewRequestFile } from './contracts.js';

const MAX_SELECTED_SOURCES = 3;
const BM25_WEIGHT = 0.7;
const PATH_PROXIMITY_WEIGHT = 0.3;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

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
  // Programming keywords (low relevance signal)
  'import',
  'class',
  'interface',
  'type',
  'async',
  'await',
  'void',
  'string',
  'number',
  'boolean',
  'true',
  'false',
  'null',
  'undefined',
  // Common English filler words
  'have',
  'will',
  'been',
  'each',
  'make',
  'like',
  'just',
  'over',
  'such',
  'than',
]);

export function selectReviewMemoryContext(input: {
  memoryContext: ReviewMemoryContext;
  activeHeadSha: string;
  files?: readonly ReviewRequestFile[];
  diff: string;
}): ReviewMemoryContext {
  if (input.memoryContext.headSha !== input.activeHeadSha) {
    // 6c: Return degraded context instead of empty when stale
    const degradedSources = input.memoryContext.sources.slice(0, MAX_SELECTED_SOURCES);

    return {
      ...input.memoryContext,
      selectedSources: degradedSources,
      diagnostics: {
        ...(input.memoryContext.diagnostics ?? { candidateCount: input.memoryContext.sources.length, sourceCount: input.memoryContext.sources.length }),
        selectionStatus: 'stale',
        selectedSourceCount: degradedSources.length,
        selectedPaths: degradedSources.map((s) => s.path),
        reason: 'Memory head SHA does not match the active review head SHA. Context may be outdated but is included as a best-effort reference.',
        activeHeadSha: input.activeHeadSha,
      },
    };
  }

  const queryTokens = collectQueryTokens(input.files, input.diff);
  const changedPaths = input.files?.map((f) => f.path) ?? [];
  const pathSegments = extractPathSegments(changedPaths);

  // Build corpus stats for BM25 IDF
  const corpusDocs = input.memoryContext.sources.map((source) =>
    tokenize([source.path, source.title, source.excerpt].join(' ')),
  );
  const avgDocLength = corpusDocs.length > 0
    ? corpusDocs.reduce((sum, doc) => sum + doc.length, 0) / corpusDocs.length
    : 1;
  const docFrequency = computeDocumentFrequency(corpusDocs);
  const corpusSize = corpusDocs.length;

  const ranked = input.memoryContext.sources
    .map((source, index) => {
      const docTokens = corpusDocs[index]!;
      const bm25Score = scoreBM25(queryTokens, docTokens, avgDocLength, docFrequency, corpusSize);
      const proximityScore = scorePathProximity(source, pathSegments);
      const combined = BM25_WEIGHT * bm25Score + PATH_PROXIMITY_WEIGHT * proximityScore;

      return { source, index, score: combined };
    })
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
      reason: 'Selected by BM25 relevance scoring with path proximity boosting.',
      activeHeadSha: input.activeHeadSha,
    },
  };
}

function collectQueryTokens(files: readonly ReviewRequestFile[] | undefined, diff: string): string[] {
  const values = [
    ...(files?.map((file) => file.path) ?? []),
    diff,
  ];

  const tokens: string[] = [];
  for (const value of values) {
    for (const token of tokenize(value)) {
      tokens.push(token);
    }
  }

  // Cap unique tokens to prevent token explosion on large diffs
  const allTokens = [...new Set(tokens)];
  return allTokens.slice(0, 300);
}

/** Compute per-term document frequency across all source documents. */
function computeDocumentFrequency(corpus: string[][]): Map<string, number> {
  const df = new Map<string, number>();
  for (const doc of corpus) {
    const seen = new Set(doc);
    for (const term of seen) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }
  return df;
}

/** BM25 scoring: TF saturation + IDF weighting + document length normalization. */
function scoreBM25(
  queryTokens: string[],
  docTokens: string[],
  avgDocLength: number,
  docFrequency: Map<string, number>,
  corpusSize: number,
): number {
  if (docTokens.length === 0) return 0;

  // Build term frequency map for the document
  const tf = new Map<string, number>();
  for (const token of docTokens) {
    tf.set(token, (tf.get(token) ?? 0) + 1);
  }

  const docLength = docTokens.length;
  let score = 0;

  // Deduplicate query tokens for scoring
  const queryTerms = new Set(queryTokens);
  for (const term of queryTerms) {
    const termFreq = tf.get(term) ?? 0;
    if (termFreq === 0) continue;

    // BM25+ / Lucene variant: +1 inside log ensures IDF is always positive
    // This is intentional for our small corpus (3-8 documents) where standard
    // BM25 IDF can go negative when n > N/2
    const n = docFrequency.get(term) ?? 0;
    const idf = Math.log((corpusSize - n + 0.5) / (n + 0.5) + 1);

    // BM25 TF component with length normalization
    const tfNorm = (termFreq * (BM25_K1 + 1)) /
      (termFreq + BM25_K1 * (1 - BM25_B + BM25_B * (docLength / avgDocLength)));

    score += idf * tfNorm;
  }

  return score;
}

/** Extract directory and filename segments from changed file paths. */
function extractPathSegments(changedPaths: string[]): Set<string> {
  const segments = new Set<string>();
  for (const filePath of changedPaths) {
    const parts = filePath.replace(/\\/g, '/').split('/');
    for (const part of parts) {
      // Add the segment itself (e.g. "auth", "login.ts")
      const cleaned = part.replace(/\.[^.]+$/, '').toLowerCase();
      if (cleaned.length >= 3) {
        segments.add(cleaned);
      }
    }
    // Also add combined directory paths (e.g., "src/auth")
    for (let i = 0; i < parts.length - 1; i++) {
      const dirPath = parts.slice(0, i + 1).join('/').toLowerCase();
      if (dirPath.length >= 3) {
        segments.add(dirPath);
      }
    }
  }
  return segments;
}

/** Score how well a memory source relates to the changed file paths. */
function scorePathProximity(source: ReviewMemorySource, pathSegments: Set<string>): number {
  if (pathSegments.size === 0) return 0;

  const sourceText = [source.path, source.title, source.excerpt].join(' ').toLowerCase();
  let matches = 0;

  for (const segment of pathSegments) {
    if (sourceText.includes(segment)) {
      matches += 1;
    }
  }

  // Normalize to 0–1 range
  return matches / pathSegments.size;
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}
