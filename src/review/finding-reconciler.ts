import type { ReviewFinding } from './contracts.js';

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
