import { describe, expect, it } from 'vitest';

import { fingerprintFinding, fingerprintFindings } from '../../src/review/finding-fingerprint.js';
import { computeFindingIdentity } from '../../src/review/finding-identity.js';
import type { ReviewFinding } from '../../src/review/contracts.js';

function createFinding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    path: 'src/auth/login.ts',
    line: 42,
    severity: 'medium',
    title: 'Missing input validation',
    body: 'The login function does not validate email format before processing.',
    ...overrides,
  };
}

describe('fingerprintFinding', () => {
  describe('legacy behavior (no identity)', () => {
    it('returns a 16-char hex fingerprint', () => {
      const fp = fingerprintFinding(createFinding());
      expect(fp).toMatch(/^[0-9a-f]{16}$/);
    });

    it('produces identical fingerprints for the same finding', () => {
      const finding = createFinding();
      expect(fingerprintFinding(finding)).toBe(fingerprintFinding(finding));
    });

    it('produces different fingerprints for different findings', () => {
      const fp1 = fingerprintFinding(createFinding({ title: 'Missing input validation' }));
      const fp2 = fingerprintFinding(createFinding({ title: 'SQL injection vulnerability' }));
      expect(fp1).not.toBe(fp2);
    });

    it('is case-insensitive on path and title', () => {
      const fp1 = fingerprintFinding(
        createFinding({ path: 'SRC/Auth/Login.ts', title: 'Missing Input Validation' }),
      );
      const fp2 = fingerprintFinding(
        createFinding({ path: 'src/auth/login.ts', title: 'missing input validation' }),
      );
      expect(fp1).toBe(fp2);
    });

    it('is not affected by line number changes', () => {
      const fp1 = fingerprintFinding(createFinding({ line: 42 }));
      const fp2 = fingerprintFinding(createFinding({ line: 100 }));
      expect(fp1).toBe(fp2);
    });
  });

  describe('with structured identity', () => {
    it('uses identity composite instead of legacy hash', () => {
      const finding = createFinding();
      const identity = computeFindingIdentity(finding);
      const fpWithIdentity = fingerprintFinding(finding, identity);
      const fpLegacy = fingerprintFinding(finding);

      // With identity, fingerprint comes from composite (first 16 chars)
      expect(fpWithIdentity).toBe(identity.composite.slice(0, 16));
      // And it differs from the legacy fingerprint
      expect(fpWithIdentity).not.toBe(fpLegacy);
    });

    it('returns a 16-char hex fingerprint when identity is provided', () => {
      const finding = createFinding();
      const identity = computeFindingIdentity(finding);
      const fp = fingerprintFinding(finding, identity);
      expect(fp).toMatch(/^[0-9a-f]{16}$/);
    });

    it('produces deterministic results with the same identity', () => {
      const finding = createFinding();
      const identity = computeFindingIdentity(finding);
      expect(fingerprintFinding(finding, identity)).toBe(fingerprintFinding(finding, identity));
    });
  });
});

describe('fingerprintFindings', () => {
  it('returns a map from index to fingerprint for all findings', () => {
    const findings = [
      createFinding({ title: 'Finding A' }),
      createFinding({ title: 'Finding B' }),
      createFinding({ title: 'Finding C' }),
    ];
    const map = fingerprintFindings(findings);
    expect(map.size).toBe(3);
    expect(map.get(0)).toMatch(/^[0-9a-f]{16}$/);
    expect(map.get(1)).toMatch(/^[0-9a-f]{16}$/);
    expect(map.get(2)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('returns distinct fingerprints for different findings', () => {
    const findings = [createFinding({ title: 'Finding A' }), createFinding({ title: 'Finding B' })];
    const map = fingerprintFindings(findings);
    expect(map.get(0)).not.toBe(map.get(1));
  });

  it('returns an empty map for an empty findings list', () => {
    const map = fingerprintFindings([]);
    expect(map.size).toBe(0);
  });
});
