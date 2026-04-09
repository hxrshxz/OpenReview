import type {
  SecretDetectionResult,
  SecretTriageResult,
  SecretTriageDecision,
} from '../review/contracts.js';

// ---------------------------------------------------------------------------
// Triage strategy interface
// ---------------------------------------------------------------------------

/** Strategy for triaging ambiguous generic secret matches. */
export interface SecretTriageStrategy {
  /** Returns true if this strategy can triage the given finding. */
  canTriage(finding: SecretDetectionResult): boolean;
  /** Evaluate the finding and return a triage decision. */
  triage(finding: SecretDetectionResult): SecretTriageResult;
}

// ---------------------------------------------------------------------------
// Shannon entropy helper
// ---------------------------------------------------------------------------

function shannonEntropy(s: string): number {
  if (s.length === 0) return 0;
  const freq = new Map<string, number>();
  for (const ch of s) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / s.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

// ---------------------------------------------------------------------------
// Common test / placeholder pattern detection
// ---------------------------------------------------------------------------

const TEST_PATTERNS = [
  /test/i,
  /mock/i,
  /fake/i,
  /dummy/i,
  /example/i,
  /sample/i,
  /fixture/i,
  /placeholder/i,
  /todo/i,
  /xxx+/i,
  /your[_-]?(?:key|token|secret|password)/i,
  /replace[_-]?me/i,
  /change[_-]?me/i,
  /insert[_-]?here/i,
];

const PROVIDER_PREFIX_PATTERNS = [
  /^AKIA/, // AWS
  /^ghp_|^gho_|^ghs_|^github_pat_/, // GitHub
  /^xox[bpsa]-/, // Slack
  /^sk_live_|^rk_live_/, // Stripe
  /^sk-proj-|^sk-ant-/, // OpenAI/Anthropic
  /^SG\./, // SendGrid
  /^pypi-/, // PyPI
  /^npm_/, // npm
  /^SK[0-9a-fA-F]/, // Twilio
];

function hasProviderPrefix(value: string): boolean {
  return PROVIDER_PREFIX_PATTERNS.some((p) => p.test(value));
}

function looksLikeTestValue(value: string): boolean {
  return TEST_PATTERNS.some((p) => p.test(value));
}

// ---------------------------------------------------------------------------
// Heuristic triage implementation
// ---------------------------------------------------------------------------

const HIGH_ENTROPY_THRESHOLD = 3.5;
const LOW_ENTROPY_THRESHOLD = 2.5;

/**
 * Heuristic-based triage for ambiguous generic secret matches.
 *
 * Decision logic:
 * - High entropy + provider-like pattern → 'likely_secret'
 * - Low entropy + common test patterns → 'likely_safe'
 * - Everything else → 'ambiguous'
 */
export class HeuristicSecretTriage implements SecretTriageStrategy {
  canTriage(finding: SecretDetectionResult): boolean {
    // Only triage generic (non-provider) findings
    return finding.detectionKind === 'generic';
  }

  triage(finding: SecretDetectionResult): SecretTriageResult {
    // Extract the candidate value from the description or use the ruleId as context
    // Since we don't have direct access to the matched value in the finding,
    // we use the description and ruleId to infer heuristic signals.
    const description = finding.description.toLowerCase();
    const entropy = this.estimateEntropyFromDescription(finding);

    // High entropy + provider-like indicators → likely a real secret
    if (entropy >= HIGH_ENTROPY_THRESHOLD && hasProviderPrefix(finding.description)) {
      return {
        decision: 'likely_secret' as SecretTriageDecision,
        confidence: 0.8,
        reason: `High entropy (${entropy.toFixed(2)}) with provider-like pattern`,
      };
    }

    // Test patterns → likely safe
    if (looksLikeTestValue(description) || looksLikeTestValue(finding.ruleId)) {
      return {
        decision: 'likely_safe' as SecretTriageDecision,
        confidence: 0.7,
        reason: 'Matches common test/placeholder pattern',
      };
    }

    // Low entropy → likely safe
    if (entropy < LOW_ENTROPY_THRESHOLD) {
      return {
        decision: 'likely_safe' as SecretTriageDecision,
        confidence: 0.6,
        reason: `Low entropy (${entropy.toFixed(2)}) suggests non-random value`,
      };
    }

    // High entropy without provider pattern → ambiguous
    if (entropy >= HIGH_ENTROPY_THRESHOLD) {
      return {
        decision: 'ambiguous' as SecretTriageDecision,
        confidence: 0.5,
        reason: `High entropy (${entropy.toFixed(2)}) but no provider pattern match`,
      };
    }

    // Default → ambiguous
    return {
      decision: 'ambiguous' as SecretTriageDecision,
      confidence: 0.4,
      reason: 'Insufficient signals for confident classification',
    };
  }

  /**
   * Estimate the entropy of the secret value from the finding description.
   * Since the actual secret value is redacted in the detection result,
   * we use the description content as a proxy.
   */
  private estimateEntropyFromDescription(finding: SecretDetectionResult): number {
    // The description typically contains rule metadata, not the secret itself.
    // Use a combination of path + ruleId entropy as a heuristic proxy.
    const combined = `${finding.path}:${finding.ruleId}:${finding.description}`;
    return shannonEntropy(combined);
  }
}

// ---------------------------------------------------------------------------
// Run triage safely (never drops findings)
// ---------------------------------------------------------------------------

/**
 * Attempt triage on a single finding. On any error, return an
 * `ambiguous` result rather than propagating the exception.
 */
export function safeTriage(
  strategy: SecretTriageStrategy,
  finding: SecretDetectionResult,
): SecretTriageResult {
  if (!strategy.canTriage(finding)) {
    return {
      decision: 'ambiguous' as SecretTriageDecision,
      confidence: 0,
      reason: 'Triage not applicable for this finding type',
    };
  }
  try {
    return strategy.triage(finding);
  } catch {
    return {
      decision: 'ambiguous' as SecretTriageDecision,
      confidence: 0,
      reason: 'Triage failed with error',
    };
  }
}
