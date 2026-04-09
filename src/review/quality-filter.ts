import type {
  ReviewFinding,
  ReviewSeverity,
  FalsePositivePattern,
  ExpandedFilterDiagnostics,
  EvidenceRejection,
  NoveltyGateMatch,
} from './contracts.js';
import { severityRank } from './contracts.js';
import {
  DEFAULT_QUALITY_THRESHOLDS,
  deriveQualitySignals,
  deriveCategoryBucket,
  type QualityThresholdOverrides,
} from './finding-quality-signals.js';

// --- Legacy ranking score ---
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

function computePostingScore(finding: ReviewFinding): number {
  const confidenceWeight = finding.confidence
    ? (CONFIDENCE_WEIGHTS[finding.confidence] ?? 0.3)
    : finding.severity === 'critical' || finding.severity === 'high'
      ? 0.6
      : 0.3;
  return confidenceWeight * SEVERITY_WEIGHTS[finding.severity];
}

function passesQualityThreshold(
  finding: ReviewFinding,
  thresholds: QualityThresholdOverrides = DEFAULT_QUALITY_THRESHOLDS,
): boolean {
  return deriveQualitySignals(finding, thresholds).passesThreshold;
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
  return NOISE_PATTERNS.some(
    (pattern) => pattern.test(finding.title) || pattern.test(finding.body),
  );
}

// --- Severity filtering (for --severity CLI flag) ---
function passesSeverityFilter(finding: ReviewFinding, minSeverity?: ReviewSeverity): boolean {
  if (!minSeverity) return true;
  return severityRank[finding.severity] <= severityRank[minSeverity];
}

// ---------------------------------------------------------------------------
// Layered gates — actionability and evidence
// ---------------------------------------------------------------------------

/** Result from an individual gate check. */
export interface GateResult {
  readonly pass: boolean;
  readonly reason: string;
}

/**
 * Returns true when a finding should bypass actionability/evidence gates.
 * Security findings (critical/high severity, security category, or carrying
 * OWASP/CWE metadata) always pass through these later gates.
 */
function isSecurityBypassForGates(finding: ReviewFinding): boolean {
  if (finding.severity === 'critical' || finding.severity === 'high') return true;
  if (finding.owaspCategory || finding.cweId) return true;
  if (deriveCategoryBucket(finding) === 'security') return true;
  return false;
}

/**
 * Layer 2 — Actionability gate.
 *
 * A finding is actionable when it provides at least one of:
 * - A concrete file reference with line number (path + line > 0)
 * - A specific suggestion (non-empty `suggestion` field)
 * - Reproduction steps (`reproductionSteps` field)
 * - Verifier status 'supported'
 * - Body contains a concrete code reference (backtick-quoted identifier)
 */
export function checkActionability(
  finding: ReviewFinding,
  verifierStatus?: 'supported' | 'unsupported' | 'insufficient_evidence',
): GateResult {
  // Concrete trigger scenario: has file + line > 0 AND body has specific reference
  if (finding.path && finding.line > 0 && /`[^`]+`/.test(finding.body)) {
    return { pass: true, reason: 'has concrete trigger with code reference' };
  }

  // Has specific suggestion
  if (finding.suggestion && finding.suggestion.trim().length > 0) {
    return { pass: true, reason: 'has specific suggestion' };
  }

  // Has reproduction steps
  if (finding.reproductionSteps && finding.reproductionSteps.trim().length > 0) {
    return { pass: true, reason: 'has reproduction steps' };
  }

  // Verifier confirmed or at least not rejected
  if (verifierStatus === 'supported' || verifierStatus === 'insufficient_evidence') {
    return { pass: true, reason: `verifier status ${verifierStatus}` };
  }

  return {
    pass: false,
    reason: 'finding lacks concrete trigger, suggestion, reproduction steps, or verifier support',
  };
}

/**
 * Vague improvement patterns — language that signals non-actionable noise
 * without tying to specific changed code.
 */
const VAGUE_IMPROVEMENT_PATTERNS: readonly RegExp[] = [
  /\bconsider (?:improving|adding|using|refactoring|restructuring)\b/i,
  /\bmight (?:want|benefit|be better)\b/i,
  /\bcould (?:benefit|be better|be improved)\b/i,
  /\bshould (?:consider|think about)\b/i,
  /\bfor better (?:readability|maintainability|clarity)\b/i,
  /\bgeneral(?:ly)? (?:speaking|it is|it's)\b/i,
  /\bas a best practice\b/i,
  /\bthis (?:can|could|might) lead to (?:issues|problems|bugs)\b/i,
];

function hasVagueImprovementLanguage(text: string): boolean {
  return VAGUE_IMPROVEMENT_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Layer 3 — Evidence gate.
 *
 * A finding must tie to changed code. It passes when:
 * - It references a path from the diff (changedPaths)
 * - It contains a snippet from the changed lines (backtick-quoted code)
 * - It is a structural/architectural finding with explicit reasoning
 *   (contains words like "architecture", "module", "dependency" with reasoning)
 *
 * Rejects vague "consider improving..." language without code ties.
 */
export function checkEvidence(
  finding: ReviewFinding,
  changedPaths: ReadonlySet<string>,
  verifierStatus?: 'supported' | 'unsupported' | 'insufficient_evidence',
): GateResult {
  // If verifier has already checked this finding against the diff, it passes evidence
  if (verifierStatus === 'supported' || verifierStatus === 'insufficient_evidence') {
    return { pass: true, reason: `verifier already checked against diff (${verifierStatus})` };
  }

  const combinedText = `${finding.title}\n${finding.body}`;

  // If finding references a changed path, it has a code tie
  if (changedPaths.has(finding.path)) {
    // Even if it references a changed path, reject purely vague findings
    if (
      hasVagueImprovementLanguage(combinedText) &&
      !/`[^`]+`/.test(finding.body) &&
      !finding.suggestion
    ) {
      return {
        pass: false,
        reason: 'vague improvement language without code-level evidence despite changed-path match',
      };
    }
    return { pass: true, reason: 'references changed file path' };
  }

  // Has code snippet from changed lines (backtick-quoted)
  if (/`[^`]+`/.test(finding.body)) {
    return { pass: true, reason: 'contains code snippet reference' };
  }

  // Structural/architectural finding with explicit reasoning
  if (
    /\b(?:architecture|module|dependency|coupling|cohesion|interface|contract|boundary)\b/i.test(
      combinedText,
    ) &&
    finding.body.length > 80
  ) {
    return { pass: true, reason: 'structural finding with explicit reasoning' };
  }

  return {
    pass: false,
    reason:
      'finding has no tie to changed code (no changed-path match, code snippet, or structural reasoning)',
  };
}

// --- Hard finding cap ---
const MAX_FINDINGS = 7;

// ---------------------------------------------------------------------------
// Layer 4 — Evidence-required gate
// ---------------------------------------------------------------------------

/**
 * Findings claiming a bug must have at least one of:
 * - A snippet from the diff (backtick-quoted code in body)
 * - A specific line reference (line > 0)
 * - Verifier 'supported' status
 *
 * Findings without evidence get tagged 'insufficient_evidence' and
 * downgraded to 'info'-equivalent severity (returned with severity
 * changed to the lower of current or 'low').
 *
 * Security findings (OWASP/CWE/security category) are exempt.
 */
export function checkEvidenceRequired(
  finding: ReviewFinding,
  verifierStatus?: 'supported' | 'unsupported' | 'insufficient_evidence',
): GateResult & { readonly downgrade?: boolean } {
  // Has verifier support — strongest evidence
  if (verifierStatus === 'supported') {
    return { pass: true, reason: 'verifier confirmed' };
  }

  // Has specific line reference
  if (finding.line > 0) {
    return { pass: true, reason: 'has specific line reference' };
  }

  // Has code snippet from diff (backtick-quoted)
  if (/`[^`]+`/.test(finding.body)) {
    return { pass: true, reason: 'has code snippet evidence' };
  }

  // Has suggestion with concrete content
  if (finding.suggestion && finding.suggestion.trim().length > 0) {
    return { pass: true, reason: 'has concrete suggestion' };
  }

  // Insufficient evidence — downgrade
  return {
    pass: false,
    downgrade: true,
    reason: 'finding claims bug without snippet, line reference, or verifier support',
  };
}

// ---------------------------------------------------------------------------
// Layer 5 — Novelty gate (learned false-positive suppression)
// ---------------------------------------------------------------------------

/** Number of days within which a correction overrides historical FP patterns. */
const CORRECTION_RECENCY_DAYS = 7;

/**
 * Check a finding against known false-positive patterns from gotcha history.
 *
 * If a pattern was previously marked as false positive with confidence > 0.7,
 * the finding is suppressed — unless a recent correction (< 7 days) overrides.
 *
 * Security findings are exempt.
 */
export function checkNoveltyGate(
  finding: ReviewFinding,
  falsePositivePatterns: readonly FalsePositivePattern[],
  now: Date = new Date(),
): GateResult & { readonly matchedPattern?: string; readonly matchedConfidence?: number } {
  if (falsePositivePatterns.length === 0) {
    return { pass: true, reason: 'no false-positive patterns to check' };
  }

  const combinedText = `${finding.title}\n${finding.body}`.toLowerCase();
  const correctionCutoff = new Date(now.getTime() - CORRECTION_RECENCY_DAYS * 24 * 60 * 60 * 1000);

  for (const fp of falsePositivePatterns) {
    if (fp.confidence <= 0.7) continue;

    // Check if pattern matches the finding text
    const patternLower = fp.pattern.toLowerCase();
    if (!combinedText.includes(patternLower)) continue;

    // Check for recent correction override
    if (fp.correctedAt) {
      const correctionDate = new Date(fp.correctedAt);
      if (correctionDate > correctionCutoff) {
        // Recent correction overrides the false-positive pattern
        continue;
      }
    }

    return {
      pass: false,
      reason: `matches known false-positive pattern: "${fp.pattern}" (confidence: ${fp.confidence})`,
      matchedPattern: fp.pattern,
      matchedConfidence: fp.confidence,
    };
  }

  return { pass: true, reason: 'no false-positive pattern match' };
}

// ---------------------------------------------------------------------------
// Layer 6 — Precision mode gate
// ---------------------------------------------------------------------------

/**
 * In precision mode, keep only findings with:
 * - Verifier 'supported' status, OR
 * - Quality score > 0.7, OR
 * - Severity 'critical' or 'high'
 *
 * Everything else is discarded (fewer but stronger findings).
 */
export function checkPrecisionMode(
  finding: ReviewFinding,
  verifierStatus?: 'supported' | 'unsupported' | 'insufficient_evidence',
  thresholds?: QualityThresholdOverrides,
): GateResult {
  // Verifier confirmed
  if (verifierStatus === 'supported') {
    return { pass: true, reason: 'verifier supported' };
  }

  // High severity findings always pass precision mode
  if (finding.severity === 'critical' || finding.severity === 'high') {
    return { pass: true, reason: 'high/critical severity' };
  }

  // Quality score check
  const signals = deriveQualitySignals(finding, thresholds);
  if (signals.pUseful > 0.7) {
    return { pass: true, reason: `quality score ${signals.pUseful} > 0.7` };
  }

  return {
    pass: false,
    reason: `precision mode: severity=${finding.severity}, quality=${signals.pUseful}, no verifier support`,
  };
}

// --- Main filter function ---
export interface QualityFilterOptions {
  readonly minSeverity?: ReviewSeverity;
  readonly maxFindings?: number;
  readonly thresholds?: QualityThresholdOverrides;
  /** Set of file paths from the diff, used by the evidence gate. */
  readonly changedPaths?: ReadonlySet<string>;
  /** Map from finding index → verifier outcome, used by the actionability gate. */
  readonly verifierStatuses?: ReadonlyMap<
    number,
    'supported' | 'unsupported' | 'insufficient_evidence'
  >;
  /** Known false-positive patterns from gotcha history for novelty gate. */
  readonly falsePositivePatterns?: readonly FalsePositivePattern[];
  /** When true, apply precision mode — keep only strong findings. */
  readonly precisionMode?: boolean;
}

export interface QualityFilterResult {
  readonly findings: readonly ReviewFinding[];
  readonly filtered: number;
  readonly filterBreakdown: {
    readonly confidence: number;
    readonly noise: number;
    readonly actionability: number;
    readonly evidence: number;
    readonly evidenceRequired: number;
    readonly novelty: number;
    readonly precision: number;
    readonly severity: number;
    readonly capped: number;
  };
  readonly expandedDiagnostics?: ExpandedFilterDiagnostics;
}

export function applyQualityFilter(
  findings: readonly ReviewFinding[],
  options: QualityFilterOptions = {},
): QualityFilterResult {
  let confidenceFiltered = 0;
  let noiseFiltered = 0;
  let actionabilityFiltered = 0;
  let evidenceFiltered = 0;
  let evidenceRequiredFiltered = 0;
  let noveltyFiltered = 0;
  let precisionFiltered = 0;
  let severityFiltered = 0;

  const changedPaths = options.changedPaths ?? new Set<string>();
  const verifierStatuses = options.verifierStatuses ?? new Map();
  const falsePositivePatterns = options.falsePositivePatterns ?? [];
  const precisionMode = options.precisionMode ?? false;

  // Expanded diagnostics collectors
  const evidenceRejections: EvidenceRejection[] = [];
  const noveltyMatches: NoveltyGateMatch[] = [];

  const surviving: ReviewFinding[] = [];

  for (let index = 0; index < findings.length; index++) {
    const finding = findings[index]!;
    const gateBypass = isSecurityBypassForGates(finding);

    // Layer 0 + Layer 1: confidence and noise gates — only critical bypasses these
    if (finding.severity !== 'critical') {
      if (!passesQualityThreshold(finding, options.thresholds)) {
        confidenceFiltered++;
        continue;
      }

      if (matchesNoisePattern(finding)) {
        noiseFiltered++;
        continue;
      }
    }

    // Layer 2 + Layer 3: actionability and evidence gates — security findings bypass
    if (!gateBypass) {
      const actionabilityResult = checkActionability(finding, verifierStatuses.get(index));
      if (!actionabilityResult.pass) {
        actionabilityFiltered++;
        continue;
      }

      const evidenceResult = checkEvidence(finding, changedPaths, verifierStatuses.get(index));
      if (!evidenceResult.pass) {
        evidenceFiltered++;
        continue;
      }
    }

    // Layer 4: Evidence-required gate — security findings bypass
    if (!gateBypass) {
      const evidenceReqResult = checkEvidenceRequired(finding, verifierStatuses.get(index));
      if (!evidenceReqResult.pass) {
        // Downgrade severity instead of filtering out
        evidenceRequiredFiltered++;
        evidenceRejections.push({
          findingTitle: finding.title,
          reason: evidenceReqResult.reason,
        });
        // Downgrade to 'low' severity (info-equivalent)
        const downgraded: ReviewFinding = {
          ...finding,
          severity: severityRank[finding.severity] < severityRank.low ? 'low' : finding.severity,
        };
        surviving.push(downgraded);
        continue;
      }
    }

    // Layer 5: Novelty gate — security findings bypass
    if (!gateBypass && falsePositivePatterns.length > 0) {
      const noveltyResult = checkNoveltyGate(finding, falsePositivePatterns);
      if (!noveltyResult.pass) {
        noveltyFiltered++;
        noveltyMatches.push({
          findingTitle: finding.title,
          matchedPattern: noveltyResult.matchedPattern ?? '',
          confidence: noveltyResult.matchedConfidence ?? 0,
        });
        continue;
      }
    }

    // Layer 6: Precision mode gate — applies when enabled
    if (precisionMode) {
      const precisionResult = checkPrecisionMode(
        finding,
        verifierStatuses.get(index),
        options.thresholds,
      );
      if (!precisionResult.pass) {
        precisionFiltered++;
        continue;
      }
    }

    // Severity filter (--severity CLI flag) applies to all findings
    if (!passesSeverityFilter(finding, options.minSeverity)) {
      severityFiltered++;
      continue;
    }

    surviving.push(finding);
  }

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

  const totalFiltered =
    confidenceFiltered +
    noiseFiltered +
    actionabilityFiltered +
    evidenceFiltered +
    evidenceRequiredFiltered +
    noveltyFiltered +
    precisionFiltered +
    severityFiltered +
    cappedCount;

  const expandedDiagnostics: ExpandedFilterDiagnostics = {
    evidenceRequired: {
      passed:
        findings.length -
        confidenceFiltered -
        noiseFiltered -
        actionabilityFiltered -
        evidenceFiltered -
        evidenceRequiredFiltered,
      downgraded: evidenceRequiredFiltered,
      rejections: evidenceRejections,
    },
    noveltyGate: {
      passed:
        findings.length -
        confidenceFiltered -
        noiseFiltered -
        actionabilityFiltered -
        evidenceFiltered -
        evidenceRequiredFiltered -
        noveltyFiltered,
      suppressed: noveltyFiltered,
      matches: noveltyMatches,
    },
    precisionMode: {
      enabled: precisionMode,
      kept: precisionMode
        ? findings.length -
          confidenceFiltered -
          noiseFiltered -
          actionabilityFiltered -
          evidenceFiltered -
          evidenceRequiredFiltered -
          noveltyFiltered -
          precisionFiltered
        : 0,
      discarded: precisionFiltered,
    },
  };

  return {
    findings: finalFindings,
    filtered: totalFiltered,
    filterBreakdown: {
      confidence: confidenceFiltered,
      noise: noiseFiltered,
      actionability: actionabilityFiltered,
      evidence: evidenceFiltered,
      evidenceRequired: evidenceRequiredFiltered,
      novelty: noveltyFiltered,
      precision: precisionFiltered,
      severity: severityFiltered,
      capped: cappedCount,
    },
    expandedDiagnostics,
  };
}

export { SEVERITY_WEIGHTS, CONFIDENCE_WEIGHTS, computePostingScore, CORRECTION_RECENCY_DAYS };
