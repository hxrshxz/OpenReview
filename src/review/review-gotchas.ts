import type { ReviewGotchaContext, ReviewGotchaEntry } from './contracts.js';
import type { RepoGotchaRecord, GotchaPatternType } from '../storage/store.js';

const DIRECTIVE_MAP: Record<GotchaPatternType, ReviewGotchaEntry['directive']> = {
  false_positive: 'SUPPRESS',
  accepted_risk: 'CAUTION',
  convention: 'CONVENTION',
  not_helpful: 'SUPPRESS',
};

/**
 * Converts stored gotcha records into a ReviewGotchaContext for prompt injection.
 * Returns undefined when there are no active gotchas, avoiding unnecessary prompt overhead.
 */
export function buildGotchaContext(
  gotchas: readonly RepoGotchaRecord[],
): ReviewGotchaContext | undefined {
  if (gotchas.length === 0) {
    return undefined;
  }

  const entries: ReviewGotchaEntry[] = gotchas.map((gotcha) => ({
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
