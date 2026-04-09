import type {
  SecretDetectionResult,
  SecretVerificationResult,
  SecretVerificationStatus,
} from '../review/contracts.js';

// ---------------------------------------------------------------------------
// Verifier interface
// ---------------------------------------------------------------------------

/** Provider-specific active verification of a detected secret. */
export interface SecretVerifier {
  /** Returns true if this verifier can attempt to verify the given finding. */
  canVerify(finding: SecretDetectionResult): boolean;
  /**
   * Attempt to actively verify whether the secret is valid.
   * MUST NOT throw — failures are reported via status 'error'.
   */
  verify(finding: SecretDetectionResult): Promise<SecretVerificationResult>;
}

// ---------------------------------------------------------------------------
// NoOp verifier (default — offline-safe, always returns 'not_supported')
// ---------------------------------------------------------------------------

/**
 * Default verifier that never performs active checks.
 * Returns `not_supported` for all findings, keeping the pipeline
 * deterministic and offline-safe.
 */
export class NoOpSecretVerifier implements SecretVerifier {
  canVerify(_finding: SecretDetectionResult): boolean {
    return false;
  }

  async verify(_finding: SecretDetectionResult): Promise<SecretVerificationResult> {
    return {
      status: 'not_supported' as SecretVerificationStatus,
      checkedAt: new Date().toISOString(),
    };
  }
}

// ---------------------------------------------------------------------------
// Composite verifier (runs the first matching verifier)
// ---------------------------------------------------------------------------

/**
 * Runs the first verifier that can handle the given finding.
 * Falls back to `not_supported` when no verifier matches.
 * Catches any thrown errors and reports status `error`.
 */
export class CompositeSecretVerifier implements SecretVerifier {
  private readonly verifiers: readonly SecretVerifier[];

  constructor(verifiers: readonly SecretVerifier[]) {
    this.verifiers = verifiers;
  }

  canVerify(finding: SecretDetectionResult): boolean {
    return this.verifiers.some((v) => v.canVerify(finding));
  }

  async verify(finding: SecretDetectionResult): Promise<SecretVerificationResult> {
    for (const verifier of this.verifiers) {
      if (!verifier.canVerify(finding)) continue;
      try {
        return await verifier.verify(finding);
      } catch (err) {
        return {
          status: 'error' as SecretVerificationStatus,
          checkedAt: new Date().toISOString(),
        };
      }
    }
    return {
      status: 'not_supported' as SecretVerificationStatus,
      checkedAt: new Date().toISOString(),
    };
  }
}

// ---------------------------------------------------------------------------
// Run verifier safely (never drops findings)
// ---------------------------------------------------------------------------

/**
 * Attempt verification on a single finding.  On any error, return an
 * `error` status rather than propagating the exception.
 */
export async function safeVerify(
  verifier: SecretVerifier,
  finding: SecretDetectionResult,
): Promise<SecretVerificationResult> {
  if (!verifier.canVerify(finding)) {
    return {
      status: 'not_supported' as SecretVerificationStatus,
      checkedAt: new Date().toISOString(),
    };
  }
  try {
    return await verifier.verify(finding);
  } catch {
    return {
      status: 'error' as SecretVerificationStatus,
      checkedAt: new Date().toISOString(),
    };
  }
}
