import type { ReviewFinding, ReviewSeverity } from './contracts.js';
import { severityRank } from './contracts.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Plan for how many findings to publish and which to overflow. */
export interface PublicationBudgetPlan {
  /** Computed soft budget (minimum floor, maximum hardMax). */
  readonly softBudget: number;
  /** Absolute maximum findings allowed (never exceeded). */
  readonly hardMax: number;
  /** Findings selected for publication, sorted by priority. */
  readonly selected: readonly ReviewFinding[];
  /** Findings that exceeded the budget, available for overflow summary. */
  readonly overflow: readonly ReviewFinding[];
  /** Human-readable summary of overflow findings for CLI/GitHub display. */
  readonly overflowSummary: string;
}

/** Context inputs for budget computation. */
export interface PublicationBudgetContext {
  /** Number of distinct root-cause clusters from the dedup stage. */
  readonly clusterCount: number;
  /** Counts of findings by severity level. */
  readonly severityMix: Record<string, number>;
  /** Fraction of findings with verifier support (0..1). */
  readonly verifierSupport: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Absolute hard maximum — never publish more than this. */
const HARD_MAX = 12;
/** Minimum soft budget — always publish at least this many (if available). */
const SOFT_FLOOR = 3;

// ---------------------------------------------------------------------------
// Budget computation
// ---------------------------------------------------------------------------

/**
 * Compute a dynamic publication budget based on finding context rather than
 * a static cap.
 *
 * Budget formula:
 * - Base: min(clusterCount, 7)
 * - Severity boost: +1 per critical finding, +0.5 per high finding
 * - Verifier boost: +1 if >50% findings have verifier support
 * - Floor: always at least SOFT_FLOOR (3)
 * - Cap: never exceed HARD_MAX (12)
 *
 * Sorting priority: severity desc → verifier support → quality score → line number
 */
export function computePublicationBudget(
  findings: readonly ReviewFinding[],
  context: PublicationBudgetContext,
): PublicationBudgetPlan {
  if (findings.length === 0) {
    return {
      softBudget: SOFT_FLOOR,
      hardMax: HARD_MAX,
      selected: [],
      overflow: [],
      overflowSummary: '',
    };
  }

  // --- Compute base budget from cluster count ---
  let budget = Math.min(context.clusterCount, 7);

  // --- Severity boost ---
  const criticalCount = context.severityMix['critical'] ?? 0;
  const highCount = context.severityMix['high'] ?? 0;
  budget += criticalCount * 1;
  budget += highCount * 0.5;

  // --- Verifier boost ---
  if (context.verifierSupport > 0.5) {
    budget += 1;
  }

  // --- Apply floor and cap ---
  const softBudget = Math.max(SOFT_FLOOR, Math.min(Math.round(budget), HARD_MAX));

  // --- Sort findings by priority ---
  const sorted = sortFindingsByPriority(findings);

  // --- Split into selected and overflow ---
  const selected = sorted.slice(0, softBudget);
  const overflow = sorted.slice(softBudget);

  // --- Build overflow summary ---
  const overflowSummary = buildOverflowSummary(overflow);

  return {
    softBudget,
    hardMax: HARD_MAX,
    selected,
    overflow,
    overflowSummary,
  };
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

/** Confidence rank for sorting (lower = better). */
const CONFIDENCE_RANK: Record<string, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Sort findings by priority for publication selection:
 * 1. Severity descending (critical first)
 * 2. Confidence descending (high first)
 * 3. Line number ascending (earlier in file first)
 */
function sortFindingsByPriority(findings: readonly ReviewFinding[]): readonly ReviewFinding[] {
  return [...findings].sort((a, b) => {
    // 1. Severity: lower rank = higher severity
    const sevDiff = severityRank[a.severity] - severityRank[b.severity];
    if (sevDiff !== 0) return sevDiff;

    // 2. Confidence: lower rank = higher confidence
    const confA = a.confidence ? (CONFIDENCE_RANK[a.confidence] ?? 3) : 3;
    const confB = b.confidence ? (CONFIDENCE_RANK[b.confidence] ?? 3) : 3;
    if (confA !== confB) return confA - confB;

    // 3. Line number ascending
    return a.line - b.line;
  });
}

// ---------------------------------------------------------------------------
// Overflow summary
// ---------------------------------------------------------------------------

/**
 * Build a human-readable summary of overflow findings grouped by severity.
 */
function buildOverflowSummary(overflow: readonly ReviewFinding[]): string {
  if (overflow.length === 0) return '';

  const bySeverity = new Map<ReviewSeverity, number>();
  for (const f of overflow) {
    bySeverity.set(f.severity, (bySeverity.get(f.severity) ?? 0) + 1);
  }

  const parts: string[] = [];
  // Order by severity rank
  const orderedSeverities: ReviewSeverity[] = ['critical', 'high', 'medium', 'low', 'nit'];
  for (const sev of orderedSeverities) {
    const count = bySeverity.get(sev);
    if (count && count > 0) {
      parts.push(`${count} ${sev}`);
    }
  }

  return `${overflow.length} additional finding(s) available: ${parts.join(', ')}`;
}
