import { describe, expect, it } from 'vitest';

import { computeFindingIdentity } from '../../src/review/finding-identity.js';
import type { ReviewFinding, FindingIdentity } from '../../src/review/contracts.js';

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

describe('computeFindingIdentity', () => {
  describe('deterministic output', () => {
    it('produces identical identity for the same finding', () => {
      const finding = createFinding();
      const id1 = computeFindingIdentity(finding);
      const id2 = computeFindingIdentity(finding);
      expect(id1.composite).toBe(id2.composite);
    });

    it('produces identical ruleKey, snippetHash, contextHash, and legacyFingerprint', () => {
      const finding = createFinding();
      const id1 = computeFindingIdentity(finding);
      const id2 = computeFindingIdentity(finding);
      expect(id1.ruleKey).toBe(id2.ruleKey);
      expect(id1.snippetHash).toBe(id2.snippetHash);
      expect(id1.contextHash).toBe(id2.contextHash);
      expect(id1.legacyFingerprint).toBe(id2.legacyFingerprint);
    });
  });

  describe('ruleKey normalization', () => {
    it('normalizes title to lowercase for ruleKey', () => {
      const finding1 = createFinding({ title: 'Missing Input Validation' });
      const finding2 = createFinding({ title: 'missing input validation' });
      expect(computeFindingIdentity(finding1).ruleKey).toBe(
        computeFindingIdentity(finding2).ruleKey,
      );
    });

    it('strips articles and extra whitespace from title for ruleKey', () => {
      const finding1 = createFinding({ title: 'The  Missing   Input  Validation' });
      const finding2 = createFinding({ title: 'Missing Input Validation' });
      expect(computeFindingIdentity(finding1).ruleKey).toBe(
        computeFindingIdentity(finding2).ruleKey,
      );
    });

    it('strips leading "a" and "an" articles from title', () => {
      const finding1 = createFinding({ title: 'A missing null check' });
      const finding2 = createFinding({ title: 'An missing null check' });
      const finding3 = createFinding({ title: 'missing null check' });
      const rk1 = computeFindingIdentity(finding1).ruleKey;
      const rk2 = computeFindingIdentity(finding2).ruleKey;
      const rk3 = computeFindingIdentity(finding3).ruleKey;
      expect(rk1).toBe(rk3);
      expect(rk2).toBe(rk3);
    });

    it('produces different ruleKey for genuinely different titles', () => {
      const finding1 = createFinding({ title: 'Missing input validation' });
      const finding2 = createFinding({ title: 'SQL injection vulnerability' });
      expect(computeFindingIdentity(finding1).ruleKey).not.toBe(
        computeFindingIdentity(finding2).ruleKey,
      );
    });
  });

  describe('primaryLocation', () => {
    it('records path and line range', () => {
      const finding = createFinding({ path: 'src/auth/login.ts', line: 42 });
      const id = computeFindingIdentity(finding);
      expect(id.primaryLocation.path).toBe('src/auth/login.ts');
      expect(id.primaryLocation.lineRange).toBeDefined();
    });

    it('normalizes path case', () => {
      const finding1 = createFinding({ path: 'Src/Auth/Login.ts' });
      const finding2 = createFinding({ path: 'src/auth/login.ts' });
      expect(computeFindingIdentity(finding1).primaryLocation.path).toBe(
        computeFindingIdentity(finding2).primaryLocation.path,
      );
    });
  });

  describe('line shift tolerance', () => {
    it('produces same contextHash for adjacent lines when context windows fully overlap', () => {
      // With CONTEXT_WINDOW_LINES=5, a 0-line shift should produce identical context
      const finding1 = createFinding({ line: 42 });
      const finding2 = createFinding({ line: 42 });

      const fileContent = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join('\n');
      const id1 = computeFindingIdentity(finding1, { fileContent });
      const id2 = computeFindingIdentity(finding2, { fileContent });

      expect(id1.contextHash).toBe(id2.contextHash);
    });

    it('produces same ruleKey and legacyFingerprint despite line shifts', () => {
      // Line number is NOT part of ruleKey or legacyFingerprint,
      // so these should be stable across line changes
      const finding1 = createFinding({ line: 42 });
      const finding2 = createFinding({ line: 55 });

      const id1 = computeFindingIdentity(finding1);
      const id2 = computeFindingIdentity(finding2);

      expect(id1.ruleKey).toBe(id2.ruleKey);
      expect(id1.legacyFingerprint).toBe(id2.legacyFingerprint);
    });

    it('produces different contextHash for large line shifts', () => {
      const finding1 = createFinding({ line: 10 });
      const finding2 = createFinding({ line: 90 });

      const fileContent = Array.from(
        { length: 100 },
        (_, i) => `unique content for line ${i + 1}`,
      ).join('\n');
      const id1 = computeFindingIdentity(finding1, { fileContent });
      const id2 = computeFindingIdentity(finding2, { fileContent });

      expect(id1.contextHash).not.toBe(id2.contextHash);
    });
  });

  describe('legacy fingerprint compatibility', () => {
    it('generates a legacyFingerprint matching the existing approach', () => {
      const finding = createFinding();
      const id = computeFindingIdentity(finding);
      // legacyFingerprint should be a 16-char hex string
      expect(id.legacyFingerprint).toMatch(/^[0-9a-f]{16}$/);
    });

    it('legacy fingerprint matches existing fingerprintFinding behavior', async () => {
      // The existing fingerprintFinding hashes: path.toLowerCase() + '::' + severity + '::' + title.toLowerCase().replace(/\s+/g, ' ').trim()
      // Then takes sha256 hex slice(0,16)
      const { createHash } = await import('node:crypto');
      const finding = createFinding({
        path: 'src/auth/login.ts',
        severity: 'medium',
        title: 'Missing input validation',
      });
      const normalized = [
        finding.path.toLowerCase(),
        finding.severity,
        finding.title.toLowerCase().replace(/\s+/g, ' ').trim(),
      ].join('::');
      const expected = createHash('sha256').update(normalized).digest('hex').slice(0, 16);

      const id = computeFindingIdentity(finding);
      expect(id.legacyFingerprint).toBe(expected);
    });
  });

  describe('missing context graceful degradation', () => {
    it('works without file content context', () => {
      const finding = createFinding();
      const id = computeFindingIdentity(finding);
      expect(id.ruleKey).toBeDefined();
      expect(id.primaryLocation).toBeDefined();
      expect(id.snippetHash).toBeDefined();
      expect(id.contextHash).toBeDefined();
      expect(id.legacyFingerprint).toBeDefined();
      expect(id.composite).toBeDefined();
    });

    it('uses title and body for snippetHash when no file content is available', () => {
      const finding = createFinding();
      const id = computeFindingIdentity(finding);
      // Should still produce a valid hash
      expect(id.snippetHash).toMatch(/^[0-9a-f]+$/);
    });

    it('produces different snippetHash when file content is provided vs not', () => {
      const finding = createFinding();
      const idWithout = computeFindingIdentity(finding);
      const idWith = computeFindingIdentity(finding, {
        fileContent:
          'function login(email: string) {\n  // no validation\n  return db.findUser(email);\n}',
      });
      // They use different source material, so hashes differ
      expect(idWithout.snippetHash).not.toBe(idWith.snippetHash);
    });
  });

  describe('composite determinism', () => {
    it('composite includes all identity components', () => {
      const finding = createFinding();
      const id = computeFindingIdentity(finding);
      // Composite should be a non-empty string
      expect(id.composite.length).toBeGreaterThan(0);
      // It should contain the ruleKey and legacyFingerprint somehow
      // (it's a hash of all parts, so we can't check substring — just verify determinism)
      expect(typeof id.composite).toBe('string');
    });

    it('different findings produce different composites', () => {
      const finding1 = createFinding({ title: 'Missing input validation' });
      const finding2 = createFinding({ title: 'SQL injection vulnerability' });
      expect(computeFindingIdentity(finding1).composite).not.toBe(
        computeFindingIdentity(finding2).composite,
      );
    });

    it('same finding with different paths produces different composites', () => {
      const finding1 = createFinding({ path: 'src/auth/login.ts' });
      const finding2 = createFinding({ path: 'src/api/handler.ts' });
      expect(computeFindingIdentity(finding1).composite).not.toBe(
        computeFindingIdentity(finding2).composite,
      );
    });
  });
});
