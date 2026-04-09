import { describe, expect, it } from 'vitest';

import {
  reconcileFindings,
  reconcileFindingsWithIdentity,
  applyHistoricalSuppression,
  type IdentifiedFinding,
  type HistoricalSuppressionInput,
} from '../../src/review/finding-reconciler.js';
import { computeFindingIdentity } from '../../src/review/finding-identity.js';
import type { ReviewFinding, Suppression } from '../../src/review/contracts.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

function identified(finding: ReviewFinding, fileContent?: string): IdentifiedFinding {
  return {
    finding,
    identity: computeFindingIdentity(finding, fileContent ? { fileContent } : undefined),
  };
}

// ---------------------------------------------------------------------------
// Legacy reconcileFindings
// ---------------------------------------------------------------------------

describe('reconcileFindings (legacy)', () => {
  it('classifies all findings as new when there are no previous fingerprints', () => {
    const findings = [createFinding({ title: 'A' }), createFinding({ title: 'B' })];
    const fingerprints = new Map<number, string>([
      [0, 'fp-a'],
      [1, 'fp-b'],
    ]);

    const result = reconcileFindings(findings, fingerprints, []);
    expect(result.newFindings).toHaveLength(2);
    expect(result.persistingFindings).toHaveLength(0);
    expect(result.resolvedFingerprints).toHaveLength(0);
  });

  it('classifies matching fingerprints as persisting', () => {
    const findings = [createFinding({ title: 'A' })];
    const fingerprints = new Map<number, string>([[0, 'fp-a']]);

    const result = reconcileFindings(findings, fingerprints, ['fp-a']);
    expect(result.newFindings).toHaveLength(0);
    expect(result.persistingFindings).toHaveLength(1);
    expect(result.resolvedFingerprints).toHaveLength(0);
  });

  it('reports disappeared fingerprints as resolved', () => {
    const findings = [createFinding({ title: 'A' })];
    const fingerprints = new Map<number, string>([[0, 'fp-a']]);

    const result = reconcileFindings(findings, fingerprints, ['fp-a', 'fp-old']);
    expect(result.resolvedFingerprints).toEqual(['fp-old']);
  });
});

// ---------------------------------------------------------------------------
// reconcileFindingsWithIdentity
// ---------------------------------------------------------------------------

describe('reconcileFindingsWithIdentity', () => {
  describe('exact identity match → persisting', () => {
    it('marks findings with identical composite as persisting', () => {
      const finding = createFinding();
      const cur = [identified(finding)];
      const prev = [identified(finding)];

      const results = reconcileFindingsWithIdentity(cur, prev);
      expect(results).toHaveLength(1);
      expect(results[0]!.outcome).toBe('persisting');
      expect(results[0]!.matchConfidence).toBe(1.0);
    });

    it('returns previousIdentity on persisting findings', () => {
      const finding = createFinding();
      const cur = [identified(finding)];
      const prev = [identified(finding)];

      const results = reconcileFindingsWithIdentity(cur, prev);
      expect(results[0]!.previousIdentity).toBeDefined();
      expect(results[0]!.previousIdentity!.composite).toBe(prev[0]!.identity.composite);
    });
  });

  describe('no previous findings → new', () => {
    it('marks all current findings as new', () => {
      const cur = [identified(createFinding({ title: 'Finding A' }))];

      const results = reconcileFindingsWithIdentity(cur, []);
      expect(results).toHaveLength(1);
      expect(results[0]!.outcome).toBe('new');
      expect(results[0]!.matchConfidence).toBe(0);
    });
  });

  describe('relaxed match: moved', () => {
    it('detects a finding moved to a different file', () => {
      const prevFinding = createFinding({
        path: 'src/auth/login.ts',
        line: 42,
        title: 'Missing input validation',
      });
      const curFinding = createFinding({
        path: 'src/auth/auth-handler.ts',
        line: 42,
        title: 'Missing input validation',
      });

      const cur = [identified(curFinding)];
      const prev = [identified(prevFinding)];

      const results = reconcileFindingsWithIdentity(cur, prev);
      // Current finding should be classified, previous should be consumed
      const currentResult = results.find((r) => r.finding === curFinding);
      expect(currentResult).toBeDefined();
      expect(currentResult!.outcome).toBe('moved');
      expect(currentResult!.previousIdentity).toBeDefined();
      expect(currentResult!.matchConfidence).toBeGreaterThan(0);
      expect(currentResult!.matchConfidence).toBeLessThan(1.0);
    });
  });

  describe('relaxed match: mutated', () => {
    it('detects a finding at the same path with changed content', () => {
      // Same file, same title, but different surrounding code.
      const fileContentV1 = Array.from({ length: 100 }, (_, i) => `line ${i + 1} version1`).join(
        '\n',
      );
      const fileContentV2 = Array.from({ length: 100 }, (_, i) => `line ${i + 1} version2`).join(
        '\n',
      );

      const finding = createFinding({
        path: 'src/auth/login.ts',
        line: 42,
        title: 'Missing input validation',
      });

      const prev = [identified(finding, fileContentV1)];
      const cur = [identified(finding, fileContentV2)];

      const results = reconcileFindingsWithIdentity(cur, prev);
      const currentResult = results.find((r) => r.finding === finding);
      expect(currentResult).toBeDefined();
      expect(currentResult!.outcome).toBe('mutated');
      expect(currentResult!.matchConfidence).toBeGreaterThan(0);
      expect(currentResult!.matchConfidence).toBeLessThan(1.0);
    });
  });

  describe('gone_fixed and gone_removed', () => {
    it('classifies unmatched previous finding as gone_fixed when file still exists', () => {
      const prevFinding = createFinding({ path: 'src/auth/login.ts' });
      const prev = [identified(prevFinding)];

      const results = reconcileFindingsWithIdentity([], prev, {
        currentFilePaths: new Set(['src/auth/login.ts']),
      });

      expect(results).toHaveLength(1);
      expect(results[0]!.outcome).toBe('gone_fixed');
      expect(results[0]!.matchConfidence).toBe(0);
    });

    it('classifies unmatched previous finding as gone_removed when file is deleted', () => {
      const prevFinding = createFinding({ path: 'src/auth/login.ts' });
      const prev = [identified(prevFinding)];

      const results = reconcileFindingsWithIdentity([], prev, {
        currentFilePaths: new Set(['src/other/file.ts']),
      });

      expect(results).toHaveLength(1);
      expect(results[0]!.outcome).toBe('gone_removed');
    });

    it('defaults to gone_fixed when no context is provided', () => {
      const prevFinding = createFinding({ path: 'src/auth/login.ts' });
      const prev = [identified(prevFinding)];

      const results = reconcileFindingsWithIdentity([], prev);
      expect(results[0]!.outcome).toBe('gone_fixed');
    });
  });

  describe('ambiguous', () => {
    it('marks findings with multiple plausible previous matches as ambiguous', () => {
      // Two previous findings with the same ruleKey at nearby lines in the same file.
      const prev1 = createFinding({
        path: 'src/auth/login.ts',
        line: 40,
        title: 'Missing input validation',
      });
      const prev2 = createFinding({
        path: 'src/auth/login.ts',
        line: 45,
        title: 'Missing input validation',
      });
      const curFinding = createFinding({
        path: 'src/auth/login.ts',
        line: 42,
        title: 'Missing input validation',
      });

      // Use different file content so composites differ between all three
      const file1 = Array.from({ length: 100 }, (_, i) => `content-a line ${i + 1}`).join('\n');
      const file2 = Array.from({ length: 100 }, (_, i) => `content-b line ${i + 1}`).join('\n');
      const file3 = Array.from({ length: 100 }, (_, i) => `content-c line ${i + 1}`).join('\n');

      const cur = [identified(curFinding, file3)];
      const prev = [identified(prev1, file1), identified(prev2, file2)];

      const results = reconcileFindingsWithIdentity(cur, prev);
      const currentResult = results.find((r) => r.finding === curFinding);
      expect(currentResult).toBeDefined();
      expect(currentResult!.outcome).toBe('ambiguous');
      expect(currentResult!.matchConfidence).toBe(0.5);
    });
  });

  describe('mixed scenario', () => {
    it('handles a mix of persisting, new, and gone findings', () => {
      const persistingFinding = createFinding({ path: 'src/a.ts', line: 10, title: 'Issue A' });
      const goneFinding = createFinding({ path: 'src/b.ts', line: 20, title: 'Issue B' });
      const newFinding = createFinding({ path: 'src/c.ts', line: 30, title: 'Issue C' });

      const cur = [identified(persistingFinding), identified(newFinding)];
      const prev = [identified(persistingFinding), identified(goneFinding)];

      const results = reconcileFindingsWithIdentity(cur, prev, {
        currentFilePaths: new Set(['src/a.ts', 'src/b.ts', 'src/c.ts']),
      });

      const outcomes = results.map((r) => r.outcome).sort();
      expect(outcomes).toContain('persisting');
      expect(outcomes).toContain('new');
      expect(outcomes).toContain('gone_fixed');
      expect(results).toHaveLength(3);
    });
  });
});

// ---------------------------------------------------------------------------
// applyHistoricalSuppression
// ---------------------------------------------------------------------------

describe('applyHistoricalSuppression', () => {
  function makeFinding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
    return {
      path: 'src/auth/login.ts',
      line: 42,
      severity: 'medium',
      title: 'Missing input validation',
      body: 'The login function does not validate email format before processing.',
      ...overrides,
    };
  }

  it('suppresses a finding that was previously published and resolved', () => {
    const finding = makeFinding({ title: 'Missing input validation' });
    const history: HistoricalSuppressionInput = {
      previousFindings: [
        {
          finding: { ...finding },
          outcome: 'gone_fixed',
          matchConfidence: 0,
        },
      ],
    };

    const result = applyHistoricalSuppression([finding], history);
    expect(result.kept).toHaveLength(0);
    expect(result.suppressed).toHaveLength(1);
    expect(result.reasons.size).toBe(1);
    const reason = [...result.reasons.values()][0];
    expect(reason).toContain('previously published and resolved');
  });

  it('suppresses a finding matching a high-confidence gotcha hint', () => {
    const finding = makeFinding({
      path: 'src/auth/login.ts',
      title: 'Missing validation check',
      body: 'The validation function is not called.',
    });
    const history: HistoricalSuppressionInput = {
      gotchaHints: [
        {
          path: 'src/auth/',
          confidence: 0.9,
          category: 'validation',
        },
      ],
    };

    const result = applyHistoricalSuppression([finding], history);
    expect(result.kept).toHaveLength(0);
    expect(result.suppressed).toHaveLength(1);
    const reason = [...result.reasons.values()][0];
    expect(reason).toContain('gotcha hint');
  });

  it('does NOT suppress a finding when gotcha confidence is below threshold', () => {
    const finding = makeFinding({
      path: 'src/auth/login.ts',
      title: 'Missing validation check',
      body: 'The validation function is not called.',
    });
    const history: HistoricalSuppressionInput = {
      gotchaHints: [
        {
          path: 'src/auth/',
          confidence: 0.5,
          category: 'validation',
        },
      ],
    };

    const result = applyHistoricalSuppression([finding], history);
    expect(result.kept).toHaveLength(1);
    expect(result.suppressed).toHaveLength(0);
  });

  it('suppresses a finding matching an active suppression record', () => {
    const finding = makeFinding({ title: 'Missing input validation' });
    const suppression: Suppression = {
      id: 'sup-1',
      repoId: 'test/repo',
      reason: 'Missing input validation',
      actor: 'user',
      scope: 'finding',
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    const history: HistoricalSuppressionInput = {
      suppressions: [suppression],
    };

    const result = applyHistoricalSuppression([finding], history);
    expect(result.kept).toHaveLength(0);
    expect(result.suppressed).toHaveLength(1);
    const reason = [...result.reasons.values()][0];
    expect(reason).toContain('active suppression record');
  });

  it('security findings survive weak gotcha evidence (below 0.95)', () => {
    const securityFinding = makeFinding({
      severity: 'critical',
      title: 'SQL injection vulnerability',
      body: 'Unsanitized user input reaches database query.',
    });
    const history: HistoricalSuppressionInput = {
      gotchaHints: [
        {
          path: 'src/auth/',
          confidence: 0.85,
          category: 'injection',
        },
      ],
    };

    const result = applyHistoricalSuppression([securityFinding], history);
    expect(result.kept).toHaveLength(1);
    expect(result.suppressed).toHaveLength(0);
  });

  it('security findings CAN be suppressed with very high confidence gotcha (>= 0.95)', () => {
    const securityFinding = makeFinding({
      severity: 'critical',
      title: 'SQL injection vulnerability',
      body: 'Unsanitized user input reaches database query.',
    });
    const history: HistoricalSuppressionInput = {
      gotchaHints: [
        {
          path: 'src/auth/',
          confidence: 0.96,
          category: 'injection',
        },
      ],
    };

    const result = applyHistoricalSuppression([securityFinding], history);
    expect(result.kept).toHaveLength(0);
    expect(result.suppressed).toHaveLength(1);
  });

  it('security findings survive historical false positive signal (require explicit suppression)', () => {
    const securityFinding = makeFinding({
      severity: 'high',
      title: 'Hardcoded credential',
      body: 'The API key is hardcoded in the source file.',
    });
    const history: HistoricalSuppressionInput = {
      previousFindings: [
        {
          finding: { ...securityFinding },
          outcome: 'gone_fixed',
          matchConfidence: 0,
        },
      ],
    };

    const result = applyHistoricalSuppression([securityFinding], history);
    // Security findings require explicit suppression records, not just resolution history
    expect(result.kept).toHaveLength(1);
    expect(result.suppressed).toHaveLength(0);
  });

  it('security findings CAN be suppressed with explicit per-finding suppression record', () => {
    const securityFinding = makeFinding({
      severity: 'high',
      title: 'Hardcoded credential',
      body: 'The API key is hardcoded in the source file.',
    });
    const suppression: Suppression = {
      id: 'sup-security-1',
      repoId: 'test/repo',
      reason: 'Hardcoded credential',
      actor: 'security-lead',
      scope: 'finding',
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    const history: HistoricalSuppressionInput = {
      suppressions: [suppression],
    };

    const result = applyHistoricalSuppression([securityFinding], history);
    expect(result.kept).toHaveLength(0);
    expect(result.suppressed).toHaveLength(1);
  });

  it('does not suppress when no historical inputs are provided', () => {
    const findings = [
      makeFinding({ title: 'Issue A' }),
      makeFinding({ title: 'Issue B', path: 'src/b.ts' }),
    ];
    const history: HistoricalSuppressionInput = {};

    const result = applyHistoricalSuppression(findings, history);
    expect(result.kept).toHaveLength(2);
    expect(result.suppressed).toHaveLength(0);
  });

  it('ignores expired suppression records', () => {
    const finding = makeFinding({ title: 'Missing input validation' });
    const suppression: Suppression = {
      id: 'sup-expired',
      repoId: 'test/repo',
      reason: 'Missing input validation',
      actor: 'user',
      scope: 'finding',
      status: 'expired',
      createdAt: new Date().toISOString(),
    };
    const history: HistoricalSuppressionInput = {
      suppressions: [suppression],
    };

    const result = applyHistoricalSuppression([finding], history);
    expect(result.kept).toHaveLength(1);
    expect(result.suppressed).toHaveLength(0);
  });

  it('provides a reason map keyed by finding key for each suppressed finding', () => {
    const finding1 = makeFinding({ title: 'Issue A', path: 'src/a.ts', line: 10 });
    const finding2 = makeFinding({ title: 'Issue B', path: 'src/b.ts', line: 20 });
    const history: HistoricalSuppressionInput = {
      previousFindings: [{ finding: finding1, outcome: 'gone_fixed', matchConfidence: 0 }],
      gotchaHints: [{ path: 'src/b.ts', confidence: 0.9, category: 'issue' }],
    };

    const result = applyHistoricalSuppression([finding1, finding2], history);
    expect(result.suppressed).toHaveLength(2);
    expect(result.reasons.size).toBe(2);
  });
});
