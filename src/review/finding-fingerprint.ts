import { createHash } from 'node:crypto';
import type { ReviewFinding } from './contracts.js';

/**
 * Generate a stable fingerprint for a review finding.
 *
 * The fingerprint is designed to survive:
 * - Line number changes (not included)
 * - Body text variation between LLM runs (not included)
 * - Minor whitespace differences (normalized)
 *
 * Changes when:
 * - File path changes (different file)
 * - Severity changes (fundamentally different assessment)
 * - Title changes significantly (different finding)
 */
export function fingerprintFinding(finding: ReviewFinding): string {
  const normalized = [
    finding.path.toLowerCase(),
    finding.severity,
    finding.title.toLowerCase().replace(/\s+/g, ' ').trim(),
  ].join('::');
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

/**
 * Compute fingerprints for all findings in a list.
 * Returns a Map from finding index to fingerprint.
 */
export function fingerprintFindings(
  findings: readonly ReviewFinding[],
): ReadonlyMap<number, string> {
  const map = new Map<number, string>();
  for (let i = 0; i < findings.length; i++) {
    map.set(i, fingerprintFinding(findings[i]!));
  }
  return map;
}
