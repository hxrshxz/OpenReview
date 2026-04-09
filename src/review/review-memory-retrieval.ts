import type {
  ReviewFinding,
  ReviewGotchaContext,
  ReviewGotchaEntry,
  ReviewMemoryContext,
  ReviewMemorySource,
  ReviewRequestFile,
} from './contracts.js';
import { buildReviewMemorySourceSearchText } from './review-memory.js';

const MAX_SELECTED_SOURCES = 3;
const MAX_FUSED_CANDIDATES = 5;
const BM25_WEIGHT = 0.7;
const PATH_PROXIMITY_WEIGHT = 0.3;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const RRF_K = 60;

type HybridReviewMemorySource = ReviewMemorySource & {
  readonly embedding?: readonly number[];
  readonly retrievalDebug?: {
    readonly lexicalRank?: number;
    readonly embeddingRank?: number;
    readonly fusedScore?: number;
  };
};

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
  queryEmbedding?: readonly number[];
}): ReviewMemoryContext {
  if (input.memoryContext.headSha !== input.activeHeadSha) {
    // 6c: Return degraded context instead of empty when stale
    const degradedSources = input.memoryContext.sources.slice(0, MAX_SELECTED_SOURCES);

    return {
      ...input.memoryContext,
      selectedSources: degradedSources,
      diagnostics: {
        ...(input.memoryContext.diagnostics ?? {
          candidateCount: input.memoryContext.sources.length,
          sourceCount: input.memoryContext.sources.length,
        }),
        selectionStatus: 'stale',
        selectedSourceCount: degradedSources.length,
        selectedPaths: degradedSources.map((s) => s.path),
        reason:
          'Memory head SHA does not match the active review head SHA. Context may be outdated but is included as a best-effort reference.',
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
  const avgDocLength =
    corpusDocs.length > 0
      ? corpusDocs.reduce((sum, doc) => sum + doc.length, 0) / corpusDocs.length
      : 1;
  const docFrequency = computeDocumentFrequency(corpusDocs);
  const corpusSize = corpusDocs.length;

  const lexicalRanked = input.memoryContext.sources
    .map((source, index) => {
      const docTokens = corpusDocs[index]!;
      const bm25Score = scoreBM25(queryTokens, docTokens, avgDocLength, docFrequency, corpusSize);
      const proximityScore = scorePathProximity(source, pathSegments);
      const combined = BM25_WEIGHT * bm25Score + PATH_PROXIMITY_WEIGHT * proximityScore;

      return { source, index, score: combined };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index);

  const ranked = selectHybridSources({
    sources: input.memoryContext.sources,
    lexicalRanked,
    queryTokens,
    pathSegments,
    changedPaths,
    ...(input.queryEmbedding ? { queryEmbedding: input.queryEmbedding } : {}),
  });

  if (ranked.length === 0) {
    return {
      ...input.memoryContext,
      selectedSources: [],
      diagnostics: {
        ...(input.memoryContext.diagnostics ?? {
          candidateCount: input.memoryContext.sources.length,
          sourceCount: input.memoryContext.sources.length,
        }),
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
      ...(input.memoryContext.diagnostics ?? {
        candidateCount: input.memoryContext.sources.length,
        sourceCount: input.memoryContext.sources.length,
      }),
      selectionStatus: 'hit',
      selectedSourceCount: ranked.length,
      selectedPaths: ranked.map((source) => source.path),
      reason:
        input.queryEmbedding &&
        ranked.some((source) => source.retrievalDebug?.embeddingRank !== undefined)
          ? 'Selected by hybrid lexical plus embedding retrieval with deterministic fusion.'
          : 'Selected by BM25 relevance scoring with path proximity boosting.',
      activeHeadSha: input.activeHeadSha,
    },
  };
}

function selectHybridSources(input: {
  sources: readonly ReviewMemorySource[];
  lexicalRanked: Array<{ source: ReviewMemorySource; index: number; score: number }>;
  queryTokens: readonly string[];
  pathSegments: ReadonlySet<string>;
  changedPaths: readonly string[];
  queryEmbedding?: readonly number[];
}): HybridReviewMemorySource[] {
  const lexicalTop = input.lexicalRanked
    .slice(0, MAX_SELECTED_SOURCES)
    .map((entry) => entry.source as HybridReviewMemorySource);

  if (!input.queryEmbedding || input.queryEmbedding.length === 0) {
    return lexicalTop;
  }

  const embeddingRanked = input.sources
    .map((source, index) => {
      const embedding = (source as HybridReviewMemorySource).embedding;
      if (!embedding || embedding.length === 0) {
        return null;
      }

      return {
        source,
        index,
        score: dotProduct(input.queryEmbedding!, embedding),
      };
    })
    .filter(
      (entry): entry is { source: ReviewMemorySource; index: number; score: number } =>
        entry !== null,
    )
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index);

  if (embeddingRanked.length === 0) {
    return lexicalTop;
  }

  const lexicalRanks = new Map<string, number>();
  for (const [index, entry] of input.lexicalRanked.entries()) {
    lexicalRanks.set(entry.source.path, index + 1);
  }

  const embeddingRanks = new Map<string, number>();
  for (const [index, entry] of embeddingRanked.entries()) {
    embeddingRanks.set(entry.source.path, index + 1);
  }

  const fusedCandidates = input.sources
    .map((source, index) => {
      const lexicalRank = lexicalRanks.get(source.path);
      const embeddingRank = embeddingRanks.get(source.path);
      if (lexicalRank === undefined && embeddingRank === undefined) {
        return null;
      }

      const fusedScore = reciprocalRankFusion(lexicalRank) + reciprocalRankFusion(embeddingRank);
      const pathProximity = scorePathProximity(source, new Set(input.pathSegments));
      const queryOverlap = scoreQueryOverlap(source, input.queryTokens);
      const changedPathMentions = scoreChangedPathMentions(source, input.changedPaths);
      const rerankScore =
        fusedScore + 0.02 * pathProximity + 0.03 * queryOverlap + 0.05 * changedPathMentions;

      return {
        source,
        index,
        lexicalRank,
        embeddingRank,
        fusedScore,
        rerankScore,
        hasLocalEvidence:
          lexicalRank !== undefined ||
          pathProximity > 0 ||
          queryOverlap > 0 ||
          changedPathMentions > 0 ||
          embeddingRank === 1,
      };
    })
    .filter((entry) => entry !== null)
    .filter((entry) => entry.hasLocalEvidence)
    .sort((left, right) => right.fusedScore - left.fusedScore || left.index - right.index)
    .slice(0, MAX_FUSED_CANDIDATES)
    .sort((left, right) => right.rerankScore - left.rerankScore || left.index - right.index)
    .slice(0, MAX_SELECTED_SOURCES)
    .map(
      (entry) =>
        ({
          ...entry.source,
          retrievalDebug: {
            ...(entry.lexicalRank !== undefined ? { lexicalRank: entry.lexicalRank } : {}),
            ...(entry.embeddingRank !== undefined ? { embeddingRank: entry.embeddingRank } : {}),
            fusedScore: Number(entry.fusedScore.toFixed(6)),
          },
        }) as HybridReviewMemorySource,
    );

  return fusedCandidates.length > 0 ? fusedCandidates : lexicalTop;
}

function collectQueryTokens(
  files: readonly ReviewRequestFile[] | undefined,
  diff: string,
): string[] {
  const values = [...(files?.map((file) => file.path) ?? []), diff];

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
    const tfNorm =
      (termFreq * (BM25_K1 + 1)) /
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
      const dirPath = parts
        .slice(0, i + 1)
        .join('/')
        .toLowerCase();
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

function reciprocalRankFusion(rank: number | undefined): number {
  return rank === undefined ? 0 : 1 / (RRF_K + rank);
}

function scoreQueryOverlap(source: ReviewMemorySource, queryTokens: readonly string[]): number {
  if (queryTokens.length === 0) {
    return 0;
  }

  const sourceTokens = new Set(tokenize(buildReviewMemorySourceSearchText(source)));
  let matches = 0;
  for (const token of queryTokens) {
    if (sourceTokens.has(token)) {
      matches += 1;
    }
  }

  return matches / queryTokens.length;
}

function scoreChangedPathMentions(
  source: ReviewMemorySource,
  changedPaths: readonly string[],
): number {
  if (changedPaths.length === 0) {
    return 0;
  }

  const sourceText = buildReviewMemorySourceSearchText(source).toLowerCase();
  let matches = 0;
  for (const changedPath of changedPaths) {
    const fileName = changedPath
      .split('/')
      .at(-1)
      ?.replace(/\.[^.]+$/, '')
      .toLowerCase();
    if (fileName && fileName.length >= 3 && sourceText.includes(fileName)) {
      matches += 1;
    }
  }

  return matches / changedPaths.length;
}

function dotProduct(left: readonly number[], right: readonly number[]): number {
  const length = Math.min(left.length, right.length);
  let score = 0;
  for (let index = 0; index < length; index += 1) {
    score += (left[index] ?? 0) * (right[index] ?? 0);
  }
  return score;
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

// ---------------------------------------------------------------------------
// Two-pass memory retrieval — post-review finding suppression
// ---------------------------------------------------------------------------

/**
 * Post-review pass: filter findings that contradict SUPPRESS gotchas.
 *
 * This is the "narrow retrieval" part of two-pass memory:
 * - Pass 1 (before review): Broad retrieval — loads top memory sources (existing behavior)
 * - Pass 2 (after review): For each finding, check if it contradicts a learned SUPPRESS gotcha
 *
 * A finding is suppressed when a SUPPRESS gotcha with effective confidence > 0.7 matches it.
 * Matching is intentionally simple (substring containment) to stay deterministic and fast.
 */
export function filterFindingsAgainstMemory(
  findings: readonly ReviewFinding[],
  gotchaContext: ReviewGotchaContext,
): { findings: ReviewFinding[]; suppressed: string[] } {
  const suppressGotchas = gotchaContext.entries.filter(
    (entry): entry is ReviewGotchaEntry & { directive: 'SUPPRESS' } =>
      entry.directive === 'SUPPRESS',
  );

  if (suppressGotchas.length === 0) {
    return { findings: [...findings], suppressed: [] };
  }

  const kept: ReviewFinding[] = [];
  const suppressed: string[] = [];

  for (const finding of findings) {
    const matchingGotcha = suppressGotchas.find((gotcha) => gotchaMatchesFinding(gotcha, finding));

    if (matchingGotcha) {
      suppressed.push(
        `Suppressed "${finding.title}" at ${finding.path}:${finding.line} — matches gotcha "${matchingGotcha.title}"`,
      );
    } else {
      kept.push(finding);
    }
  }

  return { findings: kept, suppressed };
}

/**
 * Checks whether a SUPPRESS gotcha matches a given finding.
 *
 * Match criteria (all must pass when applicable):
 * 1. If the gotcha has a `filePattern`, it must match the finding's path
 * 2. The gotcha's title or description must be semantically related to the
 *    finding's title or body (simple substring containment, case-insensitive)
 */
function gotchaMatchesFinding(gotcha: ReviewGotchaEntry, finding: ReviewFinding): boolean {
  // File pattern gate: if set, it must match the finding's path
  if (gotcha.filePattern && !filePatternMatches(gotcha.filePattern, finding.path)) {
    return false;
  }

  // Semantic relatedness via simple substring containment (case-insensitive)
  const gotchaTitle = gotcha.title.toLowerCase();
  const gotchaDescription = gotcha.description.toLowerCase();
  const findingTitle = finding.title.toLowerCase();
  const findingBody = finding.body.toLowerCase();

  // Check if gotcha title appears in finding title or body
  if (findingTitle.includes(gotchaTitle) || findingBody.includes(gotchaTitle)) {
    return true;
  }

  // Check if finding title appears in gotcha title or description
  if (gotchaTitle.includes(findingTitle) || gotchaDescription.includes(findingTitle)) {
    return true;
  }

  // Check if gotcha description appears in finding title or body
  if (findingTitle.includes(gotchaDescription) || findingBody.includes(gotchaDescription)) {
    return true;
  }

  // Check if finding title appears in gotcha description (already covered above)
  // Check if finding body contains gotcha description or vice versa
  if (findingBody.includes(gotchaDescription) || gotchaDescription.includes(findingBody)) {
    return true;
  }

  return false;
}

/**
 * Matches a gotcha's file pattern against a finding's path.
 * Supports simple glob patterns: `*` matches any segment, `**` matches any depth.
 */
function filePatternMatches(pattern: string, filePath: string): boolean {
  // Normalise separators
  const normalizedPath = filePath.replace(/\\/g, '/');
  const normalizedPattern = pattern.replace(/\\/g, '/');

  // Convert glob to regex:
  // - Escape regex special chars (except * and ?)
  // - ** → match anything (including /)
  // - *  → match anything except /
  // - ?  → match single char except /
  const regexStr = normalizedPattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '{{GLOBSTAR}}')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\{\{GLOBSTAR\}\}/g, '.*');

  const regex = new RegExp(`^${regexStr}$`);
  return regex.test(normalizedPath);
}
