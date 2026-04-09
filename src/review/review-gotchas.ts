import type {
  ReviewGotchaContext,
  ReviewGotchaEntry,
  ReviewGotchaRetrievalInput,
  GovernedMemoryContext,
} from './contracts.js';
import type { RepoGotchaRecord, GotchaPatternType } from '../storage/store.js';
import { assembleGovernedMemoryContext } from './review-governed-memory.js';
import type { ReviewStateStore } from '../storage/store.js';

const DIRECTIVE_MAP: Record<GotchaPatternType, ReviewGotchaEntry['directive']> = {
  false_positive: 'SUPPRESS',
  accepted_risk: 'CAUTION',
  convention: 'CONVENTION',
  not_helpful: 'SUPPRESS',
};

/** Decay rate per week — confidence is multiplied by this factor for each elapsed week. */
const DECAY_RATE = 0.95;
/** Gotchas below this effective confidence are excluded from review context. */
const MIN_CONFIDENCE = 0.3;
const MIN_RELEVANCE_SCORE = 0.35;
const MAX_GOTCHA_ENTRIES = 3;

/**
 * Computes the effective confidence of a gotcha after applying temporal decay
 * based on how long ago it was last reinforced.
 *
 * @deprecated Use governed memory lifecycle instead. See review-learning-lifecycle.ts
 */
export function computeEffectiveConfidence(gotcha: RepoGotchaRecord): number {
  if (!gotcha.lastReinforcedAt) return gotcha.confidence ?? 1.0;

  const weeksSinceReinforced =
    (Date.now() - new Date(gotcha.lastReinforcedAt).getTime()) / (7 * 24 * 60 * 60 * 1000);

  return Math.max(0, (gotcha.confidence ?? 1.0) * Math.pow(DECAY_RATE, weeksSinceReinforced));
}

/**
 * Converts stored gotcha records into a ReviewGotchaContext for prompt injection.
 * Filters out gotchas whose effective confidence has decayed below MIN_CONFIDENCE.
 * Returns undefined when there are no active gotchas, avoiding unnecessary prompt overhead.
 *
 * @deprecated Use governed memory lifecycle instead. See review-learning-lifecycle.ts
 */
export function buildGotchaContext(
  gotchas: readonly RepoGotchaRecord[],
  input?: ReviewGotchaRetrievalInput,
): ReviewGotchaContext | undefined {
  if (gotchas.length === 0) {
    return undefined;
  }

  const confidentGotchas = gotchas.filter(
    (gotcha) => computeEffectiveConfidence(gotcha) >= MIN_CONFIDENCE,
  );

  if (confidentGotchas.length === 0) {
    return undefined;
  }

  const relevanceSignals = extractRelevanceSignals(input);
  const selectedGotchas = relevanceSignals
    ? rankRelevantGotchas(confidentGotchas, relevanceSignals)
    : rankFallbackGotchas(confidentGotchas);

  if (selectedGotchas.length === 0) {
    return undefined;
  }

  const entries: ReviewGotchaEntry[] = selectedGotchas.map((gotcha) => ({
    directive: DIRECTIVE_MAP[gotcha.patternType],
    category: gotcha.category,
    title: gotcha.title,
    description: gotcha.description,
    ...(gotcha.filePattern ? { filePattern: gotcha.filePattern } : {}),
  }));

  return { entries };
}

/**
 * Safely loads gotcha context for a repo. Catches any errors to ensure
 * gotcha loading failures don't crash the review pipeline.
 *
 * @deprecated Use governed memory lifecycle instead. See review-learning-lifecycle.ts
 */
export function safeLoadGotchaContext(
  loadFn: () => RepoGotchaRecord[],
  input?: ReviewGotchaRetrievalInput,
): ReviewGotchaContext | undefined {
  try {
    const gotchas = loadFn();
    return buildGotchaContext(gotchas, input);
  } catch {
    // Gotcha loading failed — continue without gotchas
    return undefined;
  }
}

/**
 * Compatibility wrapper that uses the governed-memory assembly internally.
 * Returns a GovernedMemoryContext so callers can access structured learning data.
 * Falls back to empty context on errors to avoid breaking the review pipeline.
 */
export function getGovernedContext(options: {
  repoId: string;
  installationId: number;
  store: ReviewStateStore;
  repoRules?: readonly string[];
}): GovernedMemoryContext {
  try {
    return assembleGovernedMemoryContext({
      repoId: options.repoId,
      installationId: options.installationId,
      store: options.store,
      ...(options.repoRules ? { repoRules: options.repoRules } : {}),
    });
  } catch {
    // Assembly failed — return empty context
    return {
      staticRules: [],
      learnedGuidance: [],
      activeSuppressions: [],
      diagnostics: {
        totalMemories: 0,
        activeSuppressions: 0,
        staleMemories: 0,
        contradictions: 0,
      },
    };
  }
}

function extractRelevanceSignals(input: ReviewGotchaRetrievalInput | undefined):
  | {
      changedPaths: readonly string[];
      tokens: ReadonlySet<string>;
    }
  | undefined {
  const changedPaths = input?.files?.map((file) => file.path).filter(Boolean) ?? [];
  const diffTokens = tokenize(`${changedPaths.join(' ')} ${input?.diff ?? ''}`);

  if (changedPaths.length === 0) {
    return undefined;
  }

  return { changedPaths, tokens: diffTokens };
}

function rankRelevantGotchas(
  gotchas: readonly RepoGotchaRecord[],
  signals: {
    changedPaths: readonly string[];
    tokens: ReadonlySet<string>;
  },
): RepoGotchaRecord[] {
  return gotchas
    .map((gotcha, index) => ({
      gotcha,
      index,
      effectiveConfidence: computeEffectiveConfidence(gotcha),
      score: computeRelevanceScore(gotcha, signals),
      recency: gotcha.lastReinforcedAt ?? gotcha.lastSeen,
    }))
    .filter(({ score }) => score >= MIN_RELEVANCE_SCORE)
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }
      if (right.effectiveConfidence !== left.effectiveConfidence) {
        return right.effectiveConfidence - left.effectiveConfidence;
      }
      const recencyOrder = (right.recency ?? '').localeCompare(left.recency ?? '');
      if (recencyOrder !== 0) {
        return recencyOrder;
      }
      return left.index - right.index;
    })
    .slice(0, MAX_GOTCHA_ENTRIES)
    .map(({ gotcha }) => gotcha);
}

function rankFallbackGotchas(gotchas: readonly RepoGotchaRecord[]): RepoGotchaRecord[] {
  return [...gotchas]
    .sort((left, right) => {
      const confidenceDelta = computeEffectiveConfidence(right) - computeEffectiveConfidence(left);
      if (confidenceDelta !== 0) {
        return confidenceDelta;
      }

      const recencyOrder = (right.lastReinforcedAt ?? right.lastSeen).localeCompare(
        left.lastReinforcedAt ?? left.lastSeen,
      );
      if (recencyOrder !== 0) {
        return recencyOrder;
      }

      return left.id - right.id;
    })
    .slice(0, MAX_GOTCHA_ENTRIES);
}

function computeRelevanceScore(
  gotcha: RepoGotchaRecord,
  signals: {
    changedPaths: readonly string[];
    tokens: ReadonlySet<string>;
  },
): number {
  const effectiveConfidence = computeEffectiveConfidence(gotcha);
  const pathScore = computePathScore(gotcha.filePattern, signals.changedPaths);
  const gotchaTokens = tokenize(
    `${gotcha.title} ${gotcha.description} ${gotcha.filePattern ?? ''}`,
  );
  const overlapScore =
    gotchaTokens.size === 0 ? 0 : countOverlap(gotchaTokens, signals.tokens) / gotchaTokens.size;

  return effectiveConfidence * 0.35 + pathScore * 0.45 + overlapScore * 0.2;
}

function computePathScore(
  filePattern: string | undefined,
  changedPaths: readonly string[],
): number {
  if (!filePattern) {
    return 0;
  }

  if (changedPaths.some((path) => filePatternMatches(filePattern, path))) {
    return 1;
  }

  return changedPaths.some((path) => pathIncludesSafeDirectoryPrefix(filePattern, path)) ? 0.7 : 0;
}

function pathIncludesSafeDirectoryPrefix(filePattern: string, path: string): boolean {
  if (filePattern.includes('*')) {
    return false;
  }

  const prefix = filePattern.replace(/\/$/, '');
  return prefix.length > 0 && (path === prefix || path.startsWith(`${prefix}/`));
}

function filePatternMatches(filePattern: string, path: string): boolean {
  const regex = new RegExp(`^${globToRegexSource(filePattern)}$`);
  return regex.test(path);
}

function globToRegexSource(pattern: string): string {
  const segments = pattern.split('/');
  let source = '';

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const previous = segments[index - 1];

    if (typeof segment !== 'string') {
      continue;
    }

    if (segment === '**') {
      if (index > 0 && previous !== '**') {
        source += '/';
      }

      source += index === segments.length - 1 ? '(?:[^/]+(?:/[^/]+)*)?' : '(?:[^/]+/)*';
      continue;
    }

    if (index > 0 && previous !== '**') {
      source += '/';
    }

    source += segment
      .split('*')
      .map((part) => escapeRegexLiteral(part))
      .join('[^/]*');
  }

  return source;
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
}

function tokenize(value: string): ReadonlySet<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3),
  );
}

function countOverlap(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  let matches = 0;
  for (const token of left) {
    if (right.has(token)) {
      matches += 1;
    }
  }
  return matches;
}

// ---------------------------------------------------------------------------
// Gotcha suppression hints (Task 7 — historical suppression)
// ---------------------------------------------------------------------------

import type { GotchaSuppressionHint } from './finding-reconciler.js';
import type { FeedbackHistory, FindingCategoryBucket } from './finding-quality-signals.js';

/**
 * Extract suppression hints from gotcha records for use in historical suppression.
 * Only gotchas with suppressive directives (false_positive, not_helpful) are included.
 * Applies temporal decay to confidence before returning.
 */
export function extractGotchaSuppressionHints(
  gotchas: readonly RepoGotchaRecord[],
): GotchaSuppressionHint[] {
  const suppressiveTypes: ReadonlySet<GotchaPatternType> = new Set([
    'false_positive',
    'not_helpful',
  ]);

  return gotchas
    .filter((g) => suppressiveTypes.has(g.patternType))
    .map((g) => ({
      path: g.filePattern ?? '',
      confidence: computeEffectiveConfidence(g),
      category: g.category,
    }))
    .filter((hint) => hint.path.length > 0 && hint.confidence >= MIN_CONFIDENCE);
}

// ---------------------------------------------------------------------------
// Feedback-based calibration hints (Task 10)
// ---------------------------------------------------------------------------

/** Known category buckets for mapping gotcha categories to quality-signal buckets. */
const CATEGORY_BUCKET_MAP: Record<string, FindingCategoryBucket> = {
  security: 'security',
  correctness: 'correctness',
  reliability: 'reliability',
  maintainability: 'maintainability',
  performance: 'reliability',
  style: 'maintainability',
  documentation: 'maintainability',
  'best-practice': 'maintainability',
};

/**
 * Build a FeedbackHistory from gotcha records for use in threshold calibration.
 *
 * Gotchas with `false_positive` or `not_helpful` patterns count as false positive signals.
 * Gotchas with `convention` or `accepted_risk` patterns count as helpful signals.
 *
 * Each gotcha's `evidenceCount` and `reinforcementCount` contribute to the aggregated counts.
 */
export function buildFeedbackHistoryFromGotchas(
  gotchas: readonly RepoGotchaRecord[],
): FeedbackHistory {
  const byCategory: Record<string, { falsePositives: number; helpful: number }> = {};

  for (const gotcha of gotchas) {
    const bucket = CATEGORY_BUCKET_MAP[gotcha.category.toLowerCase()] ?? 'correctness';

    if (!byCategory[bucket]) {
      byCategory[bucket] = { falsePositives: 0, helpful: 0 };
    }

    const counts = byCategory[bucket];
    const weight = Math.max(1, gotcha.evidenceCount);

    if (gotcha.patternType === 'false_positive' || gotcha.patternType === 'not_helpful') {
      counts.falsePositives += weight;
    } else {
      // convention, accepted_risk → helpful signal
      counts.helpful += weight;
    }
  }

  return {
    byCategory: byCategory as Partial<
      Record<FindingCategoryBucket, { falsePositives: number; helpful: number }>
    >,
  };
}
