import type { ReviewFinding, ReviewSeverity } from './contracts.js';
import { severityRank } from './contracts.js';

// --- Severity-weighted scoring ---
const SEVERITY_WEIGHTS: Record<ReviewSeverity, number> = {
  critical: 1.0,
  high: 0.85,
  medium: 0.6,
  low: 0.35,
  nit: 0.2,
};

const CONFIDENCE_WEIGHTS: Record<string, number> = {
  high: 1.0,
  medium: 0.6,
  low: 0.3,
};

const MIN_POSTING_SCORE = 0.3;

function computePostingScore(finding: ReviewFinding): number {
  const confidenceWeight = finding.confidence
    ? (CONFIDENCE_WEIGHTS[finding.confidence] ?? 0.3)
    : finding.severity === 'critical' || finding.severity === 'high'
      ? 0.6
      : 0.3;
  return confidenceWeight * SEVERITY_WEIGHTS[finding.severity];
}

function passesConfidenceGate(finding: ReviewFinding): boolean {
  return computePostingScore(finding) >= MIN_POSTING_SCORE;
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
  return NOISE_PATTERNS.some(
    (pattern) => pattern.test(finding.title) || pattern.test(finding.body),
  );
}

// --- Severity filtering (for --severity CLI flag) ---
function passesSeverityFilter(finding: ReviewFinding, minSeverity?: ReviewSeverity): boolean {
  if (!minSeverity) return true;
  return severityRank[finding.severity] <= severityRank[minSeverity];
}

// --- Hard finding cap ---
const MAX_FINDINGS = 7;

// --- Main filter function ---
export interface QualityFilterOptions {
  readonly minSeverity?: ReviewSeverity;
  readonly maxFindings?: number;
}

export interface QualityFilterResult {
  readonly findings: readonly ReviewFinding[];
  readonly filtered: number;
  readonly filterBreakdown: {
    readonly confidence: number;
    readonly noise: number;
    readonly severity: number;
    readonly capped: number;
  };
}

export function applyQualityFilter(
  findings: readonly ReviewFinding[],
  options: QualityFilterOptions = {},
): QualityFilterResult {
  let confidenceFiltered = 0;
  let noiseFiltered = 0;
  let severityFiltered = 0;

  const surviving = findings.filter((finding) => {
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

  // Hard cap: sort by severity rank then posting score descending, take top N
  const maxFindings = options.maxFindings ?? MAX_FINDINGS;
  let cappedCount = 0;
  let finalFindings: readonly ReviewFinding[];

  if (surviving.length > maxFindings) {
    const sorted = [...surviving].sort((a, b) => {
      const severityDiff = severityRank[a.severity] - severityRank[b.severity];
      if (severityDiff !== 0) return severityDiff;
      return computePostingScore(b) - computePostingScore(a);
    });
    finalFindings = sorted.slice(0, maxFindings);
    cappedCount = surviving.length - maxFindings;
  } else {
    finalFindings = surviving;
  }

  return {
    findings: finalFindings,
    filtered: confidenceFiltered + noiseFiltered + severityFiltered + cappedCount,
    filterBreakdown: {
      confidence: confidenceFiltered,
      noise: noiseFiltered,
      severity: severityFiltered,
      capped: cappedCount,
    },
  };
}

export { SEVERITY_WEIGHTS, CONFIDENCE_WEIGHTS, computePostingScore };
