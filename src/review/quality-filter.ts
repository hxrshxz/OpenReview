import type { ReviewFinding, ReviewSeverity } from './contracts.js';
import { severityRank } from './contracts.js';

// --- Confidence gating ---
// Higher severity = lower confidence bar (we don't want to miss real criticals)
// Lower severity = higher confidence bar (noise reduction)
const CONFIDENCE_RANK: Record<string, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

// Minimum confidence needed per severity to survive filtering.
// critical/high: always shown (no confidence gate)
// medium: needs at least 'medium' confidence
// low/nit: needs 'high' confidence
const SEVERITY_CONFIDENCE_GATE: Record<ReviewSeverity, number> = {
  critical: 3, // always pass (any confidence or missing is fine)
  high: 3,     // always pass
  medium: 2,   // 'medium' or 'high' pass
  low: 1,      // only 'high' passes
  nit: 1,      // only 'high' passes
};

function passesConfidenceGate(finding: ReviewFinding): boolean {
  const gate = SEVERITY_CONFIDENCE_GATE[finding.severity];
  if (!finding.confidence) {
    // If confidence is missing, only pass for critical/high
    return finding.severity === 'critical' || finding.severity === 'high';
  }
  const rank = CONFIDENCE_RANK[finding.confidence] ?? 3;
  return rank < gate;
}

// --- Anti-pattern blocklist ---
// Vague/noise patterns that models generate to fill output
const NOISE_PATTERNS: readonly RegExp[] = [
  /^consider\s/i,
  /^you (?:might|may|could|should) (?:want to|consider)/i,
  /^(?:it would be|it might be) (?:better|good|nice|helpful)/i,
  /could be (?:improved|refactored|simplified|enhanced)/i,
  /^add (?:a )?(?:jsdoc|documentation|comment|doc comment)/i,
  /^missing (?:jsdoc|documentation|comment|doc comment)/i,
  /^(?:variable|function|method|parameter) (?:name|naming) (?:could|should|might)/i,
  /^rename \w+ to /i,
  /^this (?:code |function |method )?(?:is|seems|looks) (?:complex|long|complicated)/i,
];

function matchesNoisePattern(finding: ReviewFinding): boolean {
  const textToCheck = `${finding.title}\n${finding.body}`;
  return NOISE_PATTERNS.some(pattern => pattern.test(finding.title) || pattern.test(finding.body));
}

// --- Severity filtering (for --severity CLI flag) ---
function passesSeverityFilter(finding: ReviewFinding, minSeverity?: ReviewSeverity): boolean {
  if (!minSeverity) return true;
  return severityRank[finding.severity] <= severityRank[minSeverity];
}

// --- Main filter function ---
export interface QualityFilterOptions {
  readonly minSeverity?: ReviewSeverity;
}

export interface QualityFilterResult {
  readonly findings: readonly ReviewFinding[];
  readonly filtered: number;
  readonly filterBreakdown: {
    readonly confidence: number;
    readonly noise: number;
    readonly severity: number;
  };
}

export function applyQualityFilter(
  findings: readonly ReviewFinding[],
  options: QualityFilterOptions = {},
): QualityFilterResult {
  let confidenceFiltered = 0;
  let noiseFiltered = 0;
  let severityFiltered = 0;

  const surviving = findings.filter(finding => {
    // Never filter critical findings by confidence or noise
    if (finding.severity !== 'critical') {
      if (!passesConfidenceGate(finding)) {
        confidenceFiltered++;
        return false;
      }
      if (matchesNoisePattern(finding)) {
        noiseFiltered++;
        return false;
      }
    }

    if (!passesSeverityFilter(finding, options.minSeverity)) {
      severityFiltered++;
      return false;
    }

    return true;
  });

  return {
    findings: surviving,
    filtered: confidenceFiltered + noiseFiltered + severityFiltered,
    filterBreakdown: {
      confidence: confidenceFiltered,
      noise: noiseFiltered,
      severity: severityFiltered,
    },
  };
}
