import type {
  SecretDetectionResult,
  SecretVerificationResult,
  SecretTriageResult,
} from '../review/contracts.js';
import { severityRank } from '../review/contracts.js';
import {
  candidateHasProviderLiteralShape,
  extractRuleCandidate,
  GENERIC_SECRET_RULES,
  hasProviderLiteralShape,
  isLikelyFalsePositive,
  PROVIDER_SECRET_RULES,
  shouldFilterSecretFinding,
  shouldInspectLine,
} from './secret-validation.js';
import type { SecretVerifier } from './secret-verifier.js';
import { safeVerify } from './secret-verifier.js';
import type { SecretTriageStrategy } from './secret-triage.js';
import { safeTriage } from './secret-triage.js';

export { SECRET_RULES, isLikelyFalsePositive } from './secret-validation.js';

interface AddedLine {
  readonly path: string;
  readonly line: number;
  readonly content: string;
}

export function parseDiffAddedLines(diff: string): AddedLine[] {
  const results: AddedLine[] = [];
  let currentPath: string | undefined;
  let lineNumber = 0;

  for (const rawLine of diff.split('\n')) {
    // Detect file path from diff header: +++ b/path/to/file
    if (rawLine.startsWith('+++ b/')) {
      currentPath = rawLine.slice(6);
      continue;
    }

    // Parse hunk header for line numbering: @@ -a,b +c,d @@
    const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      lineNumber = parseInt(hunkMatch[1]!, 10);
      continue;
    }

    if (currentPath === undefined) continue;

    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      results.push({ path: currentPath, line: lineNumber, content: rawLine.slice(1) });
      lineNumber++;
    } else if (rawLine.startsWith('-') && !rawLine.startsWith('---')) {
      // Removed lines don't increment the new-file line counter
    } else {
      // Context line or other
      lineNumber++;
    }
  }

  return results;
}

export function scanDiffForSecrets(diff: string): SecretDetectionResult[] {
  const addedLines = parseDiffAddedLines(diff);
  const resultMap = new Map<string, SecretDetectionResult>();

  for (const { path, line, content } of addedLines) {
    if (!shouldInspectLine(content) || isLikelyFalsePositive(content)) continue;

    const rawProviderCandidates = PROVIDER_SECRET_RULES.flatMap((rule) => {
      if (!rule.pattern.test(content)) return [];

      const candidate = extractRuleCandidate(rule, content);
      if (candidate === undefined) return [];
      if (rule.validator && !rule.validator(candidate)) return [];
      if (shouldFilterSecretFinding(path, content, candidate)) return [];

      return [{ rule, candidate }] as const;
    });

    const providerCandidates = collapseProviderCandidates(rawProviderCandidates);

    const genericCandidates = GENERIC_SECRET_RULES.flatMap((rule) => {
      if (providerCandidates.length > 0) return [];
      if (!rule.pattern.test(content)) return [];

      const candidate = extractRuleCandidate(rule, content);
      if (candidate === undefined) return [];
      if (shouldFilterSecretFinding(path, content, candidate)) return [];
      if (candidateHasProviderLiteralShape(candidate)) return [];
      if (providerCandidates.some((provider) => provider.candidate === candidate)) return [];
      if (!providerCandidates.length && !hasProviderLiteralShape(content)) {
        return [{ rule, candidate }] as const;
      }

      return [{ rule, candidate }] as const;
    });

    for (const { rule, candidate } of [...providerCandidates, ...genericCandidates]) {
      const key = `${path}:${line}:${rule.id}:${candidate}`;

      resultMap.set(key, {
        path,
        line,
        ruleId: rule.id,
        description: rule.description,
        severity: rule.severity,
        detectionKind: rule.detectorKind,
        confidence: rule.detectorKind === 'provider' ? 'high' : 'medium',
      });
    }
  }

  return [...resultMap.values()].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );
}

function collapseProviderCandidates(
  candidates: ReadonlyArray<{ rule: (typeof PROVIDER_SECRET_RULES)[number]; candidate: string }>,
): Array<{ rule: (typeof PROVIDER_SECRET_RULES)[number]; candidate: string }> {
  const preferredByCandidate = new Map<
    string,
    { rule: (typeof PROVIDER_SECRET_RULES)[number]; candidate: string }
  >();

  for (const candidate of candidates) {
    const existing = preferredByCandidate.get(candidate.candidate);
    if (existing === undefined || compareProviderPreference(candidate.rule, existing.rule) < 0) {
      preferredByCandidate.set(candidate.candidate, candidate);
    }
  }

  return [...preferredByCandidate.values()];
}

function compareProviderPreference(
  left: (typeof PROVIDER_SECRET_RULES)[number],
  right: (typeof PROVIDER_SECRET_RULES)[number],
): number {
  const severityDelta = severityRank[left.severity] - severityRank[right.severity];
  if (severityDelta !== 0) {
    return severityDelta;
  }

  const specificityDelta = right.pattern.source.length - left.pattern.source.length;
  if (specificityDelta !== 0) {
    return specificityDelta;
  }

  return PROVIDER_SECRET_RULES.indexOf(left) - PROVIDER_SECRET_RULES.indexOf(right);
}

// ---------------------------------------------------------------------------
// Optional verifier / triage integration
// ---------------------------------------------------------------------------

/** Options for enhanced scan with optional verification and triage. */
export interface EnhancedSecretScanOptions {
  /** Optional active verifier. When provided, findings are verified after detection. */
  readonly verifier?: SecretVerifier;
  /** Optional triage strategy. When provided, ambiguous generic findings are triaged. */
  readonly triageStrategy?: SecretTriageStrategy;
}

/** Finding with optional verification and triage results attached. */
export interface EnhancedSecretFinding {
  readonly detection: SecretDetectionResult;
  readonly verification?: SecretVerificationResult;
  readonly triage?: SecretTriageResult;
}

/**
 * Run the standard secret scan, then optionally apply verification and triage.
 *
 * - Verifier runs on all findings that it can verify.
 * - Triage runs only on generic findings with no prior verification result.
 * - Errors in verifier/triage NEVER drop findings.
 */
export async function scanDiffForSecretsEnhanced(
  diff: string,
  options?: EnhancedSecretScanOptions,
): Promise<EnhancedSecretFinding[]> {
  const detections = scanDiffForSecrets(diff);

  const results: EnhancedSecretFinding[] = [];

  for (const detection of detections) {
    let verification: SecretVerificationResult | undefined;
    let triage: SecretTriageResult | undefined;

    // Step 1: Optional verification
    if (options?.verifier) {
      verification = await safeVerify(options.verifier, detection);
    }

    // Step 2: Optional triage for ambiguous generic findings
    // Only triage if: generic detection AND no verification result (or verification was not_supported/unknown)
    if (
      options?.triageStrategy &&
      detection.detectionKind === 'generic' &&
      (!verification ||
        verification.status === 'not_supported' ||
        verification.status === 'unknown')
    ) {
      triage = safeTriage(options.triageStrategy, detection);
    }

    results.push({
      detection,
      ...(verification !== undefined ? { verification } : {}),
      ...(triage !== undefined ? { triage } : {}),
    });
  }

  return results;
}
