import type { ReviewGotchaContext, ReviewGotchaEntry } from './contracts.js';
import type { RepoGotchaRecord, GotchaPatternType } from '../storage/store.js';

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

/**
 * Computes the effective confidence of a gotcha after applying temporal decay
 * based on how long ago it was last reinforced.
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
 */
export function buildGotchaContext(
  gotchas: readonly RepoGotchaRecord[],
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

  const entries: ReviewGotchaEntry[] = confidentGotchas.map((gotcha) => ({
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
 */
export function safeLoadGotchaContext(
  loadFn: () => RepoGotchaRecord[],
): ReviewGotchaContext | undefined {
  try {
    const gotchas = loadFn();
    return buildGotchaContext(gotchas);
  } catch {
    // Gotcha loading failed — continue without gotchas
    return undefined;
  }
}
