import type {
  RerankInput,
  RerankResult,
  ScoreAdjustment,
  ReviewFinding,
  DetailedSuppression,
  GovernedMemory,
} from './contracts.js';
import type { ExemplarRecord } from '../storage/store.js';
import { severityRank } from './contracts.js';

// ---------------------------------------------------------------------------
// Score adjustment constants
// ---------------------------------------------------------------------------

/** Score reduction for baseline/pattern suppression matches. */
const BASELINE_PATTERN_PENALTY = -0.3;

/** Score adjustment for learned memory matches. */
const LEARNED_MEMORY_BOOST = 0.1;
const LEARNED_MEMORY_DEMOTION = -0.1;

/** Score adjustment for exemplar matches. */
const EXEMPLAR_HELPFUL_BOOST = 0.15;
const EXEMPLAR_FALSE_POSITIVE_DEMOTION = -0.2;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Rerank a set of findings using governed memory signals.
 *
 * Pipeline:
 *   1. Exact finding suppression → mark as suppressed
 *   2. Baseline/pattern suppression → reduce score
 *   3. Learned memory boost/demotion by category match
 *   4. Exemplar similarity boost/demotion by category match
 *   5. Stable sort by finalScore descending, then severity, then line number
 *
 * Suppressed findings are sorted to the end but NOT removed.
 * All adjustments are deterministic and traceable.
 */
export function rerankFindings(inputs: readonly RerankInput[]): RerankResult[] {
  const results: RerankResult[] = inputs.map((input) => rerankSingle(input));

  // Stable sort: suppressed last, then by finalScore desc, severity asc, line asc
  results.sort((a, b) => {
    // Suppressed findings go to the end
    if (a.suppressed !== b.suppressed) {
      return a.suppressed ? 1 : -1;
    }

    // Higher score first
    if (a.finalScore !== b.finalScore) {
      return b.finalScore - a.finalScore;
    }

    // More severe first (lower rank = more severe)
    const sevA = severityRank[a.finding.severity] ?? 4;
    const sevB = severityRank[b.finding.severity] ?? 4;
    if (sevA !== sevB) {
      return sevA - sevB;
    }

    // Lower line number first
    return a.finding.line - b.finding.line;
  });

  return results;
}

// ---------------------------------------------------------------------------
// Single finding reranking
// ---------------------------------------------------------------------------

function rerankSingle(input: RerankInput): RerankResult {
  const adjustments: ScoreAdjustment[] = [];
  let score = input.baseScore;
  let suppressed = false;

  // Step 1: Exact finding suppression
  const exactMatch = findExactSuppression(input.finding, input.suppressions);
  if (exactMatch) {
    suppressed = true;
    adjustments.push({
      source: 'exact_suppression',
      delta: 0,
      reason: `Exact suppression match: ${exactMatch.reason}`,
    });
  }

  // Step 2: Baseline/pattern suppression adjustment
  if (!suppressed) {
    const patternMatch = findBaselineOrPatternSuppression(input.finding, input.suppressions);
    if (patternMatch) {
      score += BASELINE_PATTERN_PENALTY;
      adjustments.push({
        source: patternMatch.scope === 'baseline' ? 'baseline_suppression' : 'pattern_suppression',
        delta: BASELINE_PATTERN_PENALTY,
        reason: `${patternMatch.scope} suppression: ${patternMatch.reason}`,
      });
    }
  }

  // Step 3: Learned memory boost/demotion
  for (const memory of input.memories) {
    const delta = matchLearnedMemory(input.finding, memory);
    if (delta !== 0) {
      score += delta;
      adjustments.push({
        source: 'learned_memory',
        delta,
        reason: `Memory "${memory.content.slice(0, 60)}..." ${delta > 0 ? 'boost' : 'demotion'}`,
      });
    }
  }

  // Step 4: Exemplar similarity
  for (const exemplar of input.exemplars) {
    const delta = matchExemplar(input.finding, exemplar);
    if (delta !== 0) {
      score += delta;
      adjustments.push({
        source: 'exemplar',
        delta,
        reason: `Exemplar (${exemplar.outcome}) ${delta > 0 ? 'boost' : 'demotion'}: ${exemplar.title ?? exemplar.findingFingerprint ?? 'unknown'}`,
      });
    }
  }

  return {
    finding: input.finding,
    finalScore: score,
    adjustments,
    suppressed,
  };
}

// ---------------------------------------------------------------------------
// Suppression matching helpers
// ---------------------------------------------------------------------------

/**
 * Find an exact finding-scope suppression that matches the given finding.
 * Matches by fingerprint when available, or by title.
 */
function findExactSuppression(
  finding: ReviewFinding,
  suppressions: readonly DetailedSuppression[],
): DetailedSuppression | null {
  for (const sup of suppressions) {
    if (sup.scope !== 'finding') continue;
    if (sup.status !== 'active') continue;

    // Match by title (fingerprint match delegated to caller who passes matching suppressions)
    if (sup.title && finding.title === sup.title) {
      return sup;
    }

    // Fingerprint-only match (no title constraint)
    if (sup.fingerprint && !sup.title) {
      return sup;
    }
  }
  return null;
}

/**
 * Find a baseline or pattern suppression that matches the given finding.
 */
function findBaselineOrPatternSuppression(
  finding: ReviewFinding,
  suppressions: readonly DetailedSuppression[],
): DetailedSuppression | null {
  // Pattern scope first (more specific)
  for (const sup of suppressions) {
    if (sup.scope !== 'pattern') continue;
    if (sup.status !== 'active') continue;

    const categoryMatches = sup.category
      ? finding.title.toLowerCase().includes(sup.category.toLowerCase())
      : true;
    const pathMatches = sup.pathPattern ? globMatch(sup.pathPattern, finding.path) : true;

    if (categoryMatches && pathMatches) {
      return sup;
    }
  }

  // Baseline scope (broadest)
  for (const sup of suppressions) {
    if (sup.scope !== 'baseline') continue;
    if (sup.status !== 'active') continue;
    return sup;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Learned memory matching
// ---------------------------------------------------------------------------

/**
 * Determine if a learned memory applies to a finding, and return the score delta.
 * Only 'learned_preference' memories with matching category affect score.
 */
function matchLearnedMemory(finding: ReviewFinding, memory: GovernedMemory): number {
  if (memory.kind !== 'learned_preference') return 0;
  if (memory.lifecycleState === 'revoked' || memory.lifecycleState === 'expired') return 0;

  const content = memory.content.toLowerCase();
  const findingTitle = finding.title.toLowerCase();

  // Check if the memory content relates to the finding's title or category
  if (!contentOverlaps(content, findingTitle)) return 0;

  // If the memory is contradicted, demote the finding
  if (memory.lifecycleState === 'contradicted') {
    return LEARNED_MEMORY_DEMOTION;
  }

  // Approved/confirmed memories boost the finding
  return LEARNED_MEMORY_BOOST;
}

// ---------------------------------------------------------------------------
// Exemplar matching
// ---------------------------------------------------------------------------

/**
 * Determine if an exemplar applies to a finding, and return the score delta.
 * Matches by category (title) similarity.
 */
function matchExemplar(finding: ReviewFinding, exemplar: ExemplarRecord): number {
  // Must have a meaningful outcome
  if (exemplar.outcome === 'published') return 0;

  // Category/title match
  const exemplarTitle = (exemplar.title ?? '').toLowerCase();
  const findingTitle = finding.title.toLowerCase();

  if (!exemplarTitle || !contentOverlaps(exemplarTitle, findingTitle)) return 0;

  if (exemplar.outcome === 'helpful') {
    return EXEMPLAR_HELPFUL_BOOST;
  }

  if (exemplar.outcome === 'false_positive') {
    return EXEMPLAR_FALSE_POSITIVE_DEMOTION;
  }

  return 0;
}

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

/**
 * Check if two strings have meaningful token overlap.
 * Uses simple word-level containment for deterministic behavior.
 */
function contentOverlaps(a: string, b: string): boolean {
  // Direct substring containment
  if (a.includes(b) || b.includes(a)) return true;

  // Token overlap (3+ chars, at least 2 shared tokens)
  const tokensA = extractTokens(a);
  const tokensB = extractTokens(b);
  let shared = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) shared += 1;
  }
  return shared >= 2;
}

function extractTokens(text: string): ReadonlySet<string> {
  return new Set(
    text
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((t) => t.length >= 3),
  );
}

/**
 * Simple glob matching for path patterns.
 * Supports `*` (single segment) and `**` (multi-segment).
 */
function globMatch(pattern: string, filePath: string): boolean {
  const regexSource = pattern
    .split('/')
    .map((segment) => {
      if (segment === '**') return '(?:[^/]+(?:/[^/]+)*)?';
      return segment
        .split('*')
        .map((part) => part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&'))
        .join('[^/]*');
    })
    .join('/');
  return new RegExp(`^${regexSource}$`).test(filePath);
}
