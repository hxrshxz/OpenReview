import type {
  FindingIdentity,
  ReconciledFinding,
  ReconciliationOutcome,
  ReviewFinding,
  Suppression,
} from './contracts.js';

// ---------------------------------------------------------------------------
// Legacy reconciliation (preserved for backward compatibility)
// ---------------------------------------------------------------------------

export interface ReconciliationResult {
  /** Findings that are new in this review (not seen before) */
  readonly newFindings: readonly ReviewFinding[];
  /** Findings that persist from the previous review */
  readonly persistingFindings: readonly ReviewFinding[];
  /** Fingerprints from the previous review that are no longer present */
  readonly resolvedFingerprints: readonly string[];
}

/**
 * Reconcile current findings against previous review fingerprints.
 *
 * This is the **legacy** reconciliation API — it uses simple set-diff on
 * fingerprint strings. Prefer {@link reconcileFindingsWithIdentity} for
 * richer lifecycle outcomes.
 *
 * @param currentFindings - findings from the current review
 * @param currentFingerprints - fingerprints for current findings (Map<index, fingerprint>)
 * @param previousFingerprints - fingerprints from the previous review
 */
export function reconcileFindings(
  currentFindings: readonly ReviewFinding[],
  currentFingerprints: ReadonlyMap<number, string>,
  previousFingerprints: readonly string[],
): ReconciliationResult {
  const previousSet = new Set(previousFingerprints);

  const newFindings: ReviewFinding[] = [];
  const persistingFindings: ReviewFinding[] = [];
  const currentFingerprintSet = new Set<string>();

  for (let i = 0; i < currentFindings.length; i++) {
    const fingerprint = currentFingerprints.get(i);
    if (fingerprint) {
      currentFingerprintSet.add(fingerprint);
    }

    if (fingerprint && previousSet.has(fingerprint)) {
      persistingFindings.push(currentFindings[i]!);
    } else {
      newFindings.push(currentFindings[i]!);
    }
  }

  const resolvedFingerprints = previousFingerprints.filter((fp) => !currentFingerprintSet.has(fp));

  return {
    newFindings,
    persistingFindings,
    resolvedFingerprints,
  };
}

// ---------------------------------------------------------------------------
// Typed reconciliation with structured identity
// ---------------------------------------------------------------------------

/** Input shape for a finding with its computed identity. */
export interface IdentifiedFinding {
  readonly finding: ReviewFinding;
  readonly identity: FindingIdentity;
}

/** Context for the reconciler to determine gone_fixed vs gone_removed. */
export interface ReconciliationContext {
  /** Set of file paths that exist in the current review. */
  readonly currentFilePaths: ReadonlySet<string>;
}

/** Threshold for "nearby" line range overlap in relaxed matching. */
const NEARBY_LINE_THRESHOLD = 15;

/**
 * Reconcile current findings against previous findings using structured
 * identity matching.
 *
 * Matching strategy:
 * 1. **Exact match** — same `composite` identity → `persisting` (confidence 1.0)
 * 2. **Relaxed match** — same `ruleKey` + nearby location → `moved` or `mutated`
 * 3. **Unmatched current** → `new`
 * 4. **Unmatched previous** → `gone_fixed` (file still exists) or `gone_removed`
 * 5. **Multiple relaxed matches** → `ambiguous`
 */
export function reconcileFindingsWithIdentity(
  current: readonly IdentifiedFinding[],
  previous: readonly IdentifiedFinding[],
  context?: ReconciliationContext,
): readonly ReconciledFinding[] {
  const results: ReconciledFinding[] = [];

  // Track which previous findings have been consumed by a match.
  const matchedPreviousIndices = new Set<number>();
  // Track which current findings have been matched.
  const matchedCurrentIndices = new Set<number>();

  // --- Pass 1: Exact canonical identity match (composite) ---

  const previousByComposite = new Map<string, number[]>();
  for (let pi = 0; pi < previous.length; pi++) {
    const composite = previous[pi]!.identity.composite;
    const indices = previousByComposite.get(composite);
    if (indices) {
      indices.push(pi);
    } else {
      previousByComposite.set(composite, [pi]);
    }
  }

  for (let ci = 0; ci < current.length; ci++) {
    const cur = current[ci]!;
    const candidates = previousByComposite.get(cur.identity.composite);
    if (!candidates) continue;

    // Find the first unmatched previous with the same composite.
    const prevIdx = candidates.find((pi) => !matchedPreviousIndices.has(pi));
    if (prevIdx === undefined) continue;

    matchedCurrentIndices.add(ci);
    matchedPreviousIndices.add(prevIdx);

    results.push({
      finding: cur.finding,
      outcome: 'persisting',
      previousIdentity: previous[prevIdx]!.identity,
      matchConfidence: 1.0,
    });
  }

  // --- Pass 2: Relaxed match (same ruleKey + nearby location) ---

  const previousByRuleKey = new Map<string, number[]>();
  for (let pi = 0; pi < previous.length; pi++) {
    if (matchedPreviousIndices.has(pi)) continue;
    const ruleKey = previous[pi]!.identity.ruleKey;
    const indices = previousByRuleKey.get(ruleKey);
    if (indices) {
      indices.push(pi);
    } else {
      previousByRuleKey.set(ruleKey, [pi]);
    }
  }

  for (let ci = 0; ci < current.length; ci++) {
    if (matchedCurrentIndices.has(ci)) continue;
    const cur = current[ci]!;
    const candidates = previousByRuleKey.get(cur.identity.ruleKey);
    if (!candidates) continue;

    const unmatched = candidates.filter((pi) => !matchedPreviousIndices.has(pi));
    if (unmatched.length === 0) continue;

    // Find nearby candidates (same normalized path or nearby line range).
    const nearby = unmatched.filter((pi) => {
      const prev = previous[pi]!;
      return isNearbyLocation(cur.identity.primaryLocation, prev.identity.primaryLocation);
    });

    if (nearby.length > 1) {
      // Multiple plausible matches → ambiguous
      matchedCurrentIndices.add(ci);
      results.push({
        finding: cur.finding,
        outcome: 'ambiguous',
        matchConfidence: 0.5,
      });
      continue;
    }

    if (nearby.length === 1) {
      const prevIdx = nearby[0]!;
      matchedCurrentIndices.add(ci);
      matchedPreviousIndices.add(prevIdx);

      const prev = previous[prevIdx]!;
      const outcome = classifyRelaxedMatch(cur, prev);
      const confidence = computeRelaxedConfidence(cur, prev);

      results.push({
        finding: cur.finding,
        outcome,
        previousIdentity: prev.identity,
        matchConfidence: confidence,
      });
      continue;
    }

    // Same ruleKey but no nearby location — could still be a move to a
    // different file. Check for single remaining candidate on the same ruleKey.
    if (unmatched.length === 1) {
      const prevIdx = unmatched[0]!;
      matchedCurrentIndices.add(ci);
      matchedPreviousIndices.add(prevIdx);

      const prev = previous[prevIdx]!;
      results.push({
        finding: cur.finding,
        outcome: 'moved',
        previousIdentity: prev.identity,
        matchConfidence: 0.6,
      });
    }
    // If multiple non-nearby candidates exist we leave the current unmatched
    // and it will fall through to 'new' below.
  }

  // --- Pass 3: Unmatched current findings → 'new' ---

  for (let ci = 0; ci < current.length; ci++) {
    if (matchedCurrentIndices.has(ci)) continue;
    results.push({
      finding: current[ci]!.finding,
      outcome: 'new',
      matchConfidence: 0,
    });
  }

  // --- Pass 4: Unmatched previous findings → 'gone_fixed' or 'gone_removed' ---

  for (let pi = 0; pi < previous.length; pi++) {
    if (matchedPreviousIndices.has(pi)) continue;
    const prev = previous[pi]!;
    const filePath = prev.identity.primaryLocation.path;
    const fileStillExists = context?.currentFilePaths.has(filePath) ?? true;

    const outcome: ReconciliationOutcome = fileStillExists ? 'gone_fixed' : 'gone_removed';

    results.push({
      finding: prev.finding,
      outcome,
      previousIdentity: prev.identity,
      matchConfidence: 0,
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Check whether two primary locations are "nearby" — same path and
 * overlapping or close line ranges.
 */
function isNearbyLocation(
  a: FindingIdentity['primaryLocation'],
  b: FindingIdentity['primaryLocation'],
): boolean {
  if (a.path !== b.path) return false;

  // If either has no line range, consider them nearby if paths match.
  if (!a.lineRange || !b.lineRange) return true;

  const [aStart, aEnd] = a.lineRange;
  const [bStart, bEnd] = b.lineRange;

  // Check if the ranges are within NEARBY_LINE_THRESHOLD of each other.
  return aStart <= bEnd + NEARBY_LINE_THRESHOLD && bStart <= aEnd + NEARBY_LINE_THRESHOLD;
}

/**
 * Classify a relaxed match as 'moved' or 'mutated'.
 * - Different path or significantly different line range → 'moved'
 * - Same path, nearby lines, but different snippet/context → 'mutated'
 */
function classifyRelaxedMatch(
  cur: IdentifiedFinding,
  prev: IdentifiedFinding,
): 'moved' | 'mutated' {
  const samePath = cur.identity.primaryLocation.path === prev.identity.primaryLocation.path;

  if (!samePath) return 'moved';

  // Same path but different snippet or context hash → mutated
  if (
    cur.identity.snippetHash !== prev.identity.snippetHash ||
    cur.identity.contextHash !== prev.identity.contextHash
  ) {
    return 'mutated';
  }

  // Fallback: if snippet and context are the same but composite differs
  // (e.g. line range shifted slightly), it's a move within the same file.
  return 'moved';
}

/**
 * Compute a confidence score for a relaxed match based on how many
 * identity components agree.
 */
function computeRelaxedConfidence(cur: IdentifiedFinding, prev: IdentifiedFinding): number {
  let score = 0.3; // Base: ruleKey already matched

  if (cur.identity.primaryLocation.path === prev.identity.primaryLocation.path) {
    score += 0.2;
  }
  if (cur.identity.snippetHash === prev.identity.snippetHash) {
    score += 0.25;
  }
  if (cur.identity.contextHash === prev.identity.contextHash) {
    score += 0.25;
  }

  return Math.min(score, 1.0);
}

// ---------------------------------------------------------------------------
// Historical suppression
// ---------------------------------------------------------------------------

/** A gotcha-based suppression hint from repository learning history. */
export interface GotchaSuppressionHint {
  readonly path: string;
  readonly confidence: number;
  readonly category: string;
}

/** Input for historical suppression — combines previous findings, gotchas, and suppressions. */
export interface HistoricalSuppressionInput {
  readonly previousFindings?: readonly ReconciledFinding[];
  readonly gotchaHints?: readonly GotchaSuppressionHint[];
  readonly suppressions?: readonly Suppression[];
}

/** Output of historical suppression with kept/suppressed lists and reasons. */
export interface HistoricalSuppressionResult {
  readonly kept: readonly ReviewFinding[];
  readonly suppressed: readonly ReviewFinding[];
  readonly reasons: ReadonlyMap<string, string>;
}

/**
 * Check whether a finding is a security finding that requires stronger
 * evidence before it can be historically suppressed.
 */
function isSecurityFinding(finding: ReviewFinding): boolean {
  if (finding.severity === 'critical' || finding.severity === 'high') return true;
  if (finding.owaspCategory || finding.cweId) return true;
  const securityKeywords =
    /\b(?:security|vulnerability|injection|xss|csrf|auth|secret|credential|cve|cwe|owasp)\b/i;
  return securityKeywords.test(`${finding.title} ${finding.body}`);
}

/** Confidence threshold for suppressing normal findings via gotcha hints. */
const GOTCHA_SUPPRESS_THRESHOLD = 0.8;
/** Confidence threshold for suppressing security findings via gotcha hints. */
const GOTCHA_SECURITY_SUPPRESS_THRESHOLD = 0.95;

/**
 * Build a simple matching key for path+category lookup in gotcha hints.
 * Uses directory prefix matching for paths to handle file-level vs directory gotchas.
 */
function matchesGotchaHint(finding: ReviewFinding, hint: GotchaSuppressionHint): boolean {
  // Path match: exact match or finding path starts with hint path
  const pathMatch =
    finding.path === hint.path || finding.path.startsWith(hint.path.replace(/\/?$/, '/'));
  if (!pathMatch) return false;

  // Category match: check if the finding's category context matches the gotcha category
  const categoryLower = hint.category.toLowerCase();
  const findingText = `${finding.title} ${finding.body} ${finding.severity}`.toLowerCase();
  return findingText.includes(categoryLower);
}

/**
 * Build a finding key for fingerprint-based suppression matching.
 */
function buildFindingKey(finding: ReviewFinding): string {
  return `${finding.path}:${finding.line}:${finding.title}`.toLowerCase();
}

/**
 * Apply historical suppression to findings based on:
 * 1. Previous findings marked as false positives
 * 2. Gotcha hints with high confidence matching path + category
 * 3. Active suppression records matching finding fingerprints
 *
 * Security findings (critical/high severity or security category) require
 * STRONGER evidence to suppress (confidence > 0.95 or explicit suppression record).
 */
export function applyHistoricalSuppression(
  findings: readonly ReviewFinding[],
  history: HistoricalSuppressionInput,
): HistoricalSuppressionResult {
  const kept: ReviewFinding[] = [];
  const suppressed: ReviewFinding[] = [];
  const reasons = new Map<string, string>();

  // Build lookup structures from history
  const falsePositiveKeys = new Set<string>();
  if (history.previousFindings) {
    for (const prev of history.previousFindings) {
      // gone_fixed findings were previously published and are now resolved — they
      // indicate that the finding's root cause was addressed. If a finding
      // reappears with the same key, it should be treated as a false positive suppressor.
      if (prev.outcome === 'gone_fixed' || prev.outcome === 'gone_removed') {
        falsePositiveKeys.add(buildFindingKey(prev.finding));
      }
    }
  }

  // Build suppression fingerprint set from active suppressions
  const suppressionReasons = new Map<string, string>();
  if (history.suppressions) {
    for (const sup of history.suppressions) {
      if (sup.status === 'active') {
        // Use the suppression id as a key; also match by reason text for pattern-based
        suppressionReasons.set(sup.id, sup.reason);
      }
    }
  }

  for (const finding of findings) {
    const findingKey = buildFindingKey(finding);
    const isSecurity = isSecurityFinding(finding);
    let suppressReason: string | undefined;

    // Check 1: Was this finding previously published and resolved (false positive signal)?
    if (falsePositiveKeys.has(findingKey)) {
      if (isSecurity) {
        // Security findings need explicit suppression record, not just historical resolution
        // Don't suppress — but note it for diagnostics
      } else {
        suppressReason = 'previously published and resolved (historical false positive)';
      }
    }

    // Check 2: Gotcha hint with high confidence matches path + category
    if (!suppressReason && history.gotchaHints) {
      for (const hint of history.gotchaHints) {
        if (!matchesGotchaHint(finding, hint)) continue;

        const threshold = isSecurity
          ? GOTCHA_SECURITY_SUPPRESS_THRESHOLD
          : GOTCHA_SUPPRESS_THRESHOLD;

        if (hint.confidence >= threshold) {
          suppressReason = `gotcha hint: ${hint.category} (confidence ${hint.confidence.toFixed(2)})`;
          break;
        }
      }
    }

    // Check 3: Active suppression record matches finding
    if (!suppressReason && history.suppressions) {
      for (const sup of history.suppressions) {
        if (sup.status !== 'active') continue;

        // Pattern-based suppression: check if suppression scope matches
        const scopeMatch =
          sup.scope === 'baseline' ||
          (sup.scope === 'finding' &&
            sup.reason.toLowerCase().includes(finding.title.toLowerCase())) ||
          (sup.scope === 'pattern' &&
            new RegExp(sup.reason, 'i').test(`${finding.path}:${finding.title}`));

        if (scopeMatch) {
          if (isSecurity && sup.scope !== 'finding') {
            // Security findings require explicit per-finding suppression, not just pattern/baseline
            continue;
          }
          suppressReason = `active suppression record: ${sup.reason} (scope: ${sup.scope})`;
          break;
        }
      }
    }

    if (suppressReason) {
      suppressed.push(finding);
      reasons.set(findingKey, suppressReason);
    } else {
      kept.push(finding);
    }
  }

  return { kept, suppressed, reasons };
}
