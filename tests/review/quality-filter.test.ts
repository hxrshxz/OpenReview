import { describe, expect, it } from 'vitest';

import type { ReviewFinding, FalsePositivePattern } from '../../src/review/contracts.js';
import { deriveQualitySignals } from '../../src/review/finding-quality-signals.js';
import {
  applyQualityFilter,
  checkActionability,
  checkEvidence,
  checkEvidenceRequired,
  checkNoveltyGate,
  checkPrecisionMode,
} from '../../src/review/quality-filter.js';

function makeFinding(
  overrides: Partial<ReviewFinding> & Pick<ReviewFinding, 'severity'>,
): ReviewFinding {
  return {
    path: 'src/example.ts',
    line: 10,
    title: 'Test finding',
    body: 'The `processInput` call here may fail under load.',
    ...overrides,
  };
}

describe('applyQualityFilter', () => {
  // --- Threshold filtering ---

  it('critical findings always pass regardless of confidence', () => {
    const findings = [
      makeFinding({ severity: 'critical', confidence: 'low' }),
      makeFinding({ severity: 'critical', confidence: 'medium' }),
      makeFinding({ severity: 'critical', confidence: 'high' }),
      makeFinding({ severity: 'critical' }), // no confidence
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(4);
    expect(result.filtered).toBe(0);
  });

  it('uses derived threshold decisions instead of legacy posting scores only', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'medium',
        path: 'src/server/auth.ts',
        title: 'Authorization branch can be bypassed',
        body: 'A crafted request skips the changed `authorizeBranch` call and reaches protected data.',
      }),
      makeFinding({
        severity: 'medium',
        confidence: 'medium',
        path: 'src/server/helpers.ts',
        title: 'Helper could be renamed',
        body: 'This helper could be improved for readability.',
      }),
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/server/auth.ts', 'src/server/helpers.ts']),
    });

    expect(deriveQualitySignals(findings[0]!).passesThreshold).toBe(true);
    expect(deriveQualitySignals(findings[1]!).passesThreshold).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.title).toContain('Authorization branch');
    expect(result.filterBreakdown.confidence).toBe(0);
    expect(result.filterBreakdown.noise).toBe(1);
  });

  it('keeps repo thresholds ahead of language thresholds during filtering', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'medium',
        path: 'src/server/auth.ts',
        title: 'Authorization branch can be bypassed',
        body: 'A crafted request skips the changed `authorizeBranch` call and reaches protected data.',
      }),
    ];

    const result = applyQualityFilter(findings, {
      thresholds: {
        repo: { threshold: 0.8 },
        byLanguage: {
          typescript: { threshold: 0.65 },
        },
      },
    });

    expect(
      deriveQualitySignals(findings[0]!, {
        repo: { threshold: 0.8 },
        byLanguage: {
          typescript: { threshold: 0.65 },
        },
      }).threshold,
    ).toBe(0.8);
    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.confidence).toBe(1);
  });

  it('falls back to severity thresholds when no explicit overrides are provided', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'medium',
        path: 'src/server/helpers.ts',
        title: 'Fallback branch returns stale data',
        body: 'The changed fallback branch in `getCachedData` returns stale cached data after a failed refresh.',
      }),
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/server/helpers.ts']),
    });

    expect(deriveQualitySignals(findings[0]!).threshold).toBe(0.6);
    expect(result.findings).toHaveLength(1);
    expect(result.filterBreakdown.confidence).toBe(0);
  });

  it('high severity findings pass unless they miss the quality threshold', () => {
    const findings = [
      makeFinding({ severity: 'high', confidence: 'low' }),
      makeFinding({ severity: 'high', confidence: 'medium' }),
      makeFinding({ severity: 'high', confidence: 'high' }),
      makeFinding({ severity: 'high' }),
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(3);
    expect(result.filtered).toBe(1);
    expect(result.filterBreakdown.confidence).toBe(1);
  });

  it('medium severity findings need enough signal to clear the threshold', () => {
    const findings = [
      makeFinding({ severity: 'medium', confidence: 'high' }),
      makeFinding({ severity: 'medium', confidence: 'medium' }),
      makeFinding({ severity: 'medium', confidence: 'low' }),
      makeFinding({ severity: 'medium' }), // no confidence — should be filtered
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/example.ts']),
    });

    expect(result.findings).toHaveLength(2);
    expect(result.findings.map((f) => f.confidence)).toEqual(['high', 'medium']);
    expect(result.filterBreakdown.confidence).toBe(2);
  });

  it('low severity findings need strong enough signal to clear the threshold', () => {
    const findings = [
      makeFinding({ severity: 'low', confidence: 'high' }),
      makeFinding({ severity: 'low', confidence: 'medium' }),
      makeFinding({ severity: 'low', confidence: 'low' }),
      makeFinding({ severity: 'low' }), // no confidence
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/example.ts']),
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings.map((f) => f.confidence)).toEqual(['high']);
    expect(result.filterBreakdown.confidence).toBe(3);
  });

  it('nit findings are filtered even with high confidence when they stay below threshold', () => {
    const findings = [
      makeFinding({ severity: 'nit', confidence: 'high' }),
      makeFinding({ severity: 'nit', confidence: 'medium' }),
      makeFinding({ severity: 'nit', confidence: 'low' }),
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.confidence).toBe(3);
  });

  // --- Anti-pattern blocklist ---

  it('filters noise pattern: "consider adding"', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'high',
        title: 'Consider adding input validation',
      }),
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.noise).toBe(1);
  });

  it('filters noise pattern: "add documentation"', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'high',
        title: 'Add documentation for this function',
      }),
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.noise).toBe(1);
  });

  it('filters noise pattern in body: "could be improved"', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'high',
        title: 'Code quality',
        body: 'This function could be improved significantly.',
      }),
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.noise).toBe(1);
  });

  it('filters noise: "you might want to consider"', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'high',
        title: 'You might want to consider using a Map',
      }),
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.noise).toBe(1);
  });

  it('filters noise: "missing jsdoc"', () => {
    const findings = [
      makeFinding({
        severity: 'medium',
        confidence: 'high',
        title: 'Missing JSDoc comment',
      }),
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.noise).toBe(1);
  });

  it('critical findings bypass noise filter', () => {
    const findings = [
      makeFinding({
        severity: 'critical',
        confidence: 'high',
        title: 'Consider adding input validation',
        body: 'SQL injection possible',
      }),
    ];

    const result = applyQualityFilter(findings);

    // Critical bypasses both confidence and noise gates
    expect(result.findings).toHaveLength(1);
  });

  // --- Severity filtering (--severity flag) ---

  it('severity filter: --severity high filters out medium/low/nit', () => {
    const findings = [
      makeFinding({ severity: 'critical', confidence: 'high' }),
      makeFinding({ severity: 'high', confidence: 'high' }),
      makeFinding({ severity: 'medium', confidence: 'high' }),
      makeFinding({ severity: 'low', confidence: 'high' }),
      makeFinding({ severity: 'nit', confidence: 'high' }),
    ];

    const result = applyQualityFilter(findings, {
      minSeverity: 'high',
      changedPaths: new Set(['src/example.ts']),
    });

    const surviving = result.findings.map((f) => f.severity);
    expect(surviving).toEqual(['critical', 'high']);
    // nit filtered by confidence (score 0.2), medium+low filtered by severity
    expect(result.filterBreakdown.confidence).toBe(1);
    expect(result.filterBreakdown.severity).toBe(2);
  });

  it('severity filter: --severity critical shows only critical', () => {
    const findings = [
      makeFinding({ severity: 'critical', confidence: 'high' }),
      makeFinding({ severity: 'high', confidence: 'high' }),
    ];

    const result = applyQualityFilter(findings, { minSeverity: 'critical' });

    expect(result.findings).toHaveLength(1);
    expect(result.findings.map((f) => f.severity)).toEqual(['critical']);
    expect(result.filterBreakdown.severity).toBe(1);
  });

  it('severity filter: --severity nit shows all that pass confidence gate', () => {
    const findings = [
      makeFinding({ severity: 'critical', confidence: 'high' }),
      makeFinding({ severity: 'high', confidence: 'high' }),
      makeFinding({ severity: 'medium', confidence: 'high' }),
      makeFinding({ severity: 'low', confidence: 'high' }),
      makeFinding({ severity: 'nit', confidence: 'high' }),
    ];

    const result = applyQualityFilter(findings, {
      minSeverity: 'nit',
      changedPaths: new Set(['src/example.ts']),
    });

    // nit is filtered by confidence gate (score 0.2 < 0.3), not by severity
    expect(result.findings).toHaveLength(4);
    expect(result.filterBreakdown.severity).toBe(0);
    expect(result.filterBreakdown.confidence).toBe(1);
  });

  // --- Edge cases ---

  it('empty findings array returns empty result', () => {
    const result = applyQualityFilter([]);

    expect(result.findings).toHaveLength(0);
    expect(result.filtered).toBe(0);
    expect(result.filterBreakdown).toEqual({
      confidence: 0,
      noise: 0,
      actionability: 0,
      evidence: 0,
      evidenceRequired: 0,
      novelty: 0,
      precision: 0,
      severity: 0,
      capped: 0,
    });
  });

  it('filter count is reported correctly across all filter stages', () => {
    const findings = [
      // Survives all filters
      makeFinding({ severity: 'critical', confidence: 'high' }),
      // Filtered by confidence (medium severity, low confidence)
      makeFinding({ severity: 'medium', confidence: 'low' }),
      // Filtered by noise (medium severity, high confidence, but noisy title)
      makeFinding({
        severity: 'medium',
        confidence: 'high',
        title: 'Consider adding error handling',
      }),
      // Filtered by confidence (nit, high confidence → score too low)
      makeFinding({ severity: 'nit', confidence: 'high', title: 'Real issue' }),
    ];

    const result = applyQualityFilter(findings, {
      minSeverity: 'medium',
      changedPaths: new Set(['src/example.ts']),
    });

    expect(result.findings).toHaveLength(1);
    expect(result.filtered).toBe(3);
    // medium+low and nit+high both filtered by confidence
    expect(result.filterBreakdown.confidence).toBe(2);
    expect(result.filterBreakdown.noise).toBe(1);
    expect(result.filterBreakdown.severity).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Actionability gate
// ---------------------------------------------------------------------------

describe('checkActionability', () => {
  it('passes finding with concrete code reference in body', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 42,
      severity: 'medium',
      title: 'Missing null check',
      body: 'The `user.profile` reference can be null when the session expires.',
    };

    const result = checkActionability(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('concrete trigger');
  });

  it('passes finding with explicit suggestion field', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 42,
      severity: 'medium',
      title: 'Missing null check',
      body: 'The user object may be null here.',
      suggestion: 'Add a null check before accessing user.profile',
    };

    const result = checkActionability(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('suggestion');
  });

  it('passes finding with reproduction steps', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 42,
      severity: 'medium',
      title: 'SQL injection',
      body: 'Unsanitized input in query.',
      reproductionSteps: '1. Send malicious input to /api/users',
    };

    const result = checkActionability(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('reproduction steps');
  });

  it('passes finding with verifier status supported', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 42,
      severity: 'medium',
      title: 'Potential race condition',
      body: 'The shared state may be corrupted.',
    };

    const result = checkActionability(finding, 'supported');
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('verifier status supported');
  });

  it('rejects vague finding without concrete trigger, suggestion, or verifier support', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 0,
      severity: 'medium',
      title: 'Code could be better',
      body: 'The code structure needs improvement.',
    };

    const result = checkActionability(finding);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain('lacks concrete trigger');
  });

  it('rejects finding with line but no code reference in body', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 42,
      severity: 'medium',
      title: 'Code quality issue',
      body: 'This section of code needs attention.',
    };

    const result = checkActionability(finding);
    expect(result.pass).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Evidence gate
// ---------------------------------------------------------------------------

describe('checkEvidence', () => {
  const changedPaths = new Set(['src/auth.ts', 'src/db.ts']);

  it('passes finding referencing a changed file path with code reference', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 42,
      severity: 'medium',
      title: 'Missing null check',
      body: 'The `user.profile` reference can be null.',
    };

    const result = checkEvidence(finding, changedPaths);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('changed file path');
  });

  it('passes finding with code snippet reference', () => {
    const finding: ReviewFinding = {
      path: 'src/utils.ts',
      line: 10,
      severity: 'medium',
      title: 'Incorrect conversion',
      body: 'The `parseInt(value, 10)` call here drops fractional parts.',
    };

    const result = checkEvidence(finding, changedPaths);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('code snippet');
  });

  it('passes structural finding with explicit reasoning', () => {
    const finding: ReviewFinding = {
      path: 'src/services/payment.ts',
      line: 1,
      severity: 'medium',
      title: 'Tight module coupling',
      body: 'The payment module directly imports from the authentication module, creating a circular dependency chain that will break when either interface changes independently.',
    };

    const result = checkEvidence(finding, changedPaths);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('structural');
  });

  it('rejects finding with no tie to changed code', () => {
    const finding: ReviewFinding = {
      path: 'src/unrelated.ts',
      line: 10,
      severity: 'medium',
      title: 'General observation',
      body: 'This is a general observation about the code.',
    };

    const result = checkEvidence(finding, changedPaths);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain('no tie to changed code');
  });

  it('rejects vague improvement language even when path matches', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 10,
      severity: 'medium',
      title: 'Code improvement',
      body: 'Consider improving the error handling for better readability and maintainability.',
    };

    const result = checkEvidence(finding, changedPaths);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain('vague improvement language');
  });

  it('allows changed-path finding with vague language if it has code snippet', () => {
    const finding: ReviewFinding = {
      path: 'src/auth.ts',
      line: 10,
      severity: 'medium',
      title: 'Could benefit from improvement',
      body: 'The `handleAuth` function could benefit from caching the token result.',
    };

    const result = checkEvidence(finding, changedPaths);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('changed file path');
  });
});

// ---------------------------------------------------------------------------
// Security bypass for gates
// ---------------------------------------------------------------------------

describe('security findings bypass gates', () => {
  it('critical severity bypasses actionability and evidence gates', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/unrelated.ts',
        line: 0,
        severity: 'critical',
        title: 'Vague critical finding',
        body: 'Something is very wrong.',
      },
    ];

    const result = applyQualityFilter(findings);
    expect(result.findings).toHaveLength(1);
    expect(result.filterBreakdown.actionability).toBe(0);
    expect(result.filterBreakdown.evidence).toBe(0);
  });

  it('high severity bypasses actionability and evidence gates', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/unrelated.ts',
        line: 0,
        severity: 'high',
        confidence: 'high',
        title: 'Vague high finding',
        body: 'Something is wrong.',
      },
    ];

    const result = applyQualityFilter(findings);
    expect(result.findings).toHaveLength(1);
    expect(result.filterBreakdown.actionability).toBe(0);
    expect(result.filterBreakdown.evidence).toBe(0);
  });

  it('finding with OWASP category bypasses gates regardless of severity', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/handler.ts',
        line: 5,
        severity: 'medium',
        confidence: 'high',
        title: 'Injection risk',
        body: 'User input reaches query without sanitization.',
        owaspCategory: 'A03:2021-Injection',
      },
    ];

    const result = applyQualityFilter(findings);
    expect(result.findings).toHaveLength(1);
  });

  it('finding with CWE ID bypasses gates regardless of severity', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/handler.ts',
        line: 5,
        severity: 'medium',
        confidence: 'high',
        title: 'SQL Injection',
        body: 'Raw SQL query with user input.',
        cweId: 'CWE-89',
      },
    ];

    const result = applyQualityFilter(findings);
    expect(result.findings).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Gate diagnostics populate suppression breakdown
// ---------------------------------------------------------------------------

describe('gate diagnostics in filter breakdown', () => {
  it('actionability gate count is tracked in breakdown', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 0,
        severity: 'medium',
        confidence: 'high',
        title: 'Vague issue',
        body: 'Something is wrong here.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
    });
    // The finding has no backtick, no suggestion, no repro, no verifier → actionability fails
    expect(result.filterBreakdown.actionability).toBe(1);
  });

  it('evidence gate count is tracked in breakdown', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/unrelated.ts',
        line: 10,
        severity: 'medium',
        confidence: 'high',
        title: 'Some issue',
        body: 'The `checkInput` function has a flaw.',
      },
    ];

    // Path is not in changedPaths but body has backtick → passes actionability,
    // but still has code snippet so it passes evidence too
    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/other.ts']),
    });
    // Actually, body has backtick so evidence gate should pass via code snippet
    expect(result.filterBreakdown.evidence).toBe(0);
    expect(result.findings).toHaveLength(1);
  });

  it('evidence gate rejects finding with no code tie', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/unrelated.ts',
        line: 10,
        severity: 'medium',
        confidence: 'high',
        title: 'Some issue',
        body: 'There is an error in this function.',
        suggestion: 'Fix the error handling.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/other.ts']),
    });
    // Has suggestion so passes actionability, but no code tie → evidence gate fails
    expect(result.filterBreakdown.evidence).toBe(1);
    expect(result.findings).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Evidence-required gate
// ---------------------------------------------------------------------------

describe('checkEvidenceRequired', () => {
  it('passes finding with verifier supported status', () => {
    const finding = makeFinding({
      severity: 'medium',
      line: 0,
      body: 'Something is wrong.',
    });

    const result = checkEvidenceRequired(finding, 'supported');
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('verifier confirmed');
  });

  it('passes finding with specific line reference', () => {
    const finding = makeFinding({
      severity: 'medium',
      line: 42,
      body: 'Something is wrong.',
    });

    const result = checkEvidenceRequired(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('line reference');
  });

  it('passes finding with code snippet in body', () => {
    const finding = makeFinding({
      severity: 'medium',
      line: 0,
      body: 'The `processInput` function can fail.',
    });

    const result = checkEvidenceRequired(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('code snippet');
  });

  it('passes finding with concrete suggestion', () => {
    const finding = makeFinding({
      severity: 'medium',
      line: 0,
      body: 'There is a problem.',
      suggestion: 'Add null check before access.',
    });

    const result = checkEvidenceRequired(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('concrete suggestion');
  });

  it('fails and marks downgrade for finding without evidence', () => {
    const finding = makeFinding({
      severity: 'medium',
      line: 0,
      body: 'There is a problem here somewhere.',
    });

    const result = checkEvidenceRequired(finding);
    expect(result.pass).toBe(false);
    expect(result.downgrade).toBe(true);
    expect(result.reason).toContain('without snippet');
  });
});

describe('evidence-required gate in applyQualityFilter', () => {
  it('downgrades findings without evidence to low severity', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 0,
        severity: 'medium',
        confidence: 'high',
        title: 'Vague bug claim',
        body: 'There might be a bug here somewhere.',
      },
    ];

    // Finding has no suggestion, no line, no backtick, no verifier
    // Needs to pass actionability first — give it a suggestion for that
    // Actually, without suggestion/repro/backtick/verifier the actionability gate
    // will reject it first. So we need a finding that passes actionability
    // but fails evidence-required.
    // Actionability passes with verifier status 'insufficient_evidence'
    const verifierStatuses = new Map<
      number,
      'supported' | 'unsupported' | 'insufficient_evidence'
    >();
    verifierStatuses.set(0, 'insufficient_evidence');

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
      verifierStatuses,
    });

    // Passes actionability (verifier insufficient_evidence)
    // Passes evidence (verifier status counts)
    // Fails evidence-required: line=0, no backtick, verifier is insufficient_evidence not supported
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.severity).toBe('low');
    expect(result.filterBreakdown.evidenceRequired).toBe(1);
  });

  it('security findings bypass evidence-required gate', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 0,
        severity: 'critical',
        title: 'Security issue',
        body: 'There is a vulnerability.',
      },
    ];

    const result = applyQualityFilter(findings);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.severity).toBe('critical');
    expect(result.filterBreakdown.evidenceRequired).toBe(0);
  });

  it('finding with verifier supported passes evidence-required', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 0,
        severity: 'medium',
        confidence: 'high',
        title: 'Confirmed bug',
        body: 'The verifier confirms this issue.',
        suggestion: 'Fix it.',
      },
    ];

    const verifierStatuses = new Map<
      number,
      'supported' | 'unsupported' | 'insufficient_evidence'
    >();
    verifierStatuses.set(0, 'supported');

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
      verifierStatuses,
    });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.severity).toBe('medium'); // not downgraded
    expect(result.filterBreakdown.evidenceRequired).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Novelty gate
// ---------------------------------------------------------------------------

describe('checkNoveltyGate', () => {
  const now = new Date('2026-04-09T12:00:00Z');

  it('passes when no false-positive patterns exist', () => {
    const finding = makeFinding({ severity: 'medium' });
    const result = checkNoveltyGate(finding, [], now);
    expect(result.pass).toBe(true);
  });

  it('suppresses finding matching high-confidence FP pattern', () => {
    const finding = makeFinding({
      severity: 'medium',
      title: 'Missing error handling',
      body: 'The function lacks error handling.',
    });

    const patterns: FalsePositivePattern[] = [
      {
        pattern: 'missing error handling',
        category: 'correctness',
        confidence: 0.9,
        lastSeenAt: '2026-04-01T00:00:00Z',
      },
    ];

    const result = checkNoveltyGate(finding, patterns, now);
    expect(result.pass).toBe(false);
    expect(result.matchedPattern).toBe('missing error handling');
    expect(result.matchedConfidence).toBe(0.9);
  });

  it('ignores low-confidence FP patterns (<=0.7)', () => {
    const finding = makeFinding({
      severity: 'medium',
      title: 'Missing error handling',
      body: 'The function lacks error handling.',
    });

    const patterns: FalsePositivePattern[] = [
      {
        pattern: 'missing error handling',
        category: 'correctness',
        confidence: 0.5,
        lastSeenAt: '2026-04-01T00:00:00Z',
      },
    ];

    const result = checkNoveltyGate(finding, patterns, now);
    expect(result.pass).toBe(true);
  });

  it('respects recent correction override (< 7 days)', () => {
    const finding = makeFinding({
      severity: 'medium',
      title: 'Missing error handling',
      body: 'The function lacks error handling.',
    });

    const patterns: FalsePositivePattern[] = [
      {
        pattern: 'missing error handling',
        category: 'correctness',
        confidence: 0.9,
        lastSeenAt: '2026-04-01T00:00:00Z',
        correctedAt: '2026-04-08T00:00:00Z', // 1 day ago — within 7-day window
      },
    ];

    const result = checkNoveltyGate(finding, patterns, now);
    expect(result.pass).toBe(true); // correction overrides the FP pattern
  });

  it('does not override with old correction (> 7 days)', () => {
    const finding = makeFinding({
      severity: 'medium',
      title: 'Missing error handling',
      body: 'The function lacks error handling.',
    });

    const patterns: FalsePositivePattern[] = [
      {
        pattern: 'missing error handling',
        category: 'correctness',
        confidence: 0.9,
        lastSeenAt: '2026-04-01T00:00:00Z',
        correctedAt: '2026-03-01T00:00:00Z', // > 7 days ago
      },
    ];

    const result = checkNoveltyGate(finding, patterns, now);
    expect(result.pass).toBe(false); // old correction doesn't help
  });
});

describe('novelty gate in applyQualityFilter', () => {
  it('suppresses finding matching known FP pattern', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 10,
        severity: 'medium',
        confidence: 'high',
        title: 'Missing error handling in callback',
        body: 'The `handleRequest` callback lacks error handling.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
      falsePositivePatterns: [
        {
          pattern: 'missing error handling',
          category: 'correctness',
          confidence: 0.85,
          lastSeenAt: '2026-04-01T00:00:00Z',
        },
      ],
    });

    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.novelty).toBe(1);
    expect(result.expandedDiagnostics?.noveltyGate.suppressed).toBe(1);
    expect(result.expandedDiagnostics?.noveltyGate.matches).toHaveLength(1);
    expect(result.expandedDiagnostics?.noveltyGate.matches[0]?.matchedPattern).toBe(
      'missing error handling',
    );
  });

  it('security findings bypass novelty gate', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/auth.ts',
        line: 10,
        severity: 'medium',
        confidence: 'high',
        title: 'Missing error handling in auth',
        body: 'The `validateToken` callback lacks error handling.',
        owaspCategory: 'A07:2021-Identification',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/auth.ts']),
      falsePositivePatterns: [
        {
          pattern: 'missing error handling',
          category: 'correctness',
          confidence: 0.9,
          lastSeenAt: '2026-04-01T00:00:00Z',
        },
      ],
    });

    // Security finding (OWASP) bypasses gates
    expect(result.findings).toHaveLength(1);
    expect(result.filterBreakdown.novelty).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Precision mode gate
// ---------------------------------------------------------------------------

describe('checkPrecisionMode', () => {
  it('passes finding with verifier supported status', () => {
    const finding = makeFinding({ severity: 'medium', confidence: 'medium' });
    const result = checkPrecisionMode(finding, 'supported');
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('verifier supported');
  });

  it('passes critical finding regardless of quality score', () => {
    const finding = makeFinding({ severity: 'critical', confidence: 'low' });
    const result = checkPrecisionMode(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('high/critical');
  });

  it('passes high severity finding', () => {
    const finding = makeFinding({ severity: 'high', confidence: 'low' });
    const result = checkPrecisionMode(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('high/critical');
  });

  it('passes medium finding with quality score > 0.7', () => {
    // medium + high confidence → pUseful = 0.61 + 0.08 = 0.69 < 0.7
    // Actually let's check: high confidence → pTruePositive = 0.86, pUseful = 0.94
    const finding = makeFinding({ severity: 'medium', confidence: 'high' });
    const result = checkPrecisionMode(finding);
    expect(result.pass).toBe(true);
    expect(result.reason).toContain('quality score');
  });

  it('rejects medium finding with low quality score', () => {
    // medium + low confidence → pTruePositive = 0.29, pUseful = 0.37
    const finding = makeFinding({ severity: 'medium', confidence: 'low' });
    const result = checkPrecisionMode(finding);
    expect(result.pass).toBe(false);
    expect(result.reason).toContain('precision mode');
  });

  it('rejects low severity finding without verifier support', () => {
    const finding = makeFinding({ severity: 'low', confidence: 'medium' });
    const result = checkPrecisionMode(finding);
    // low + medium confidence → pTruePositive = 0.61, pUseful = 0.69 < 0.7
    expect(result.pass).toBe(false);
    expect(result.reason).toContain('precision mode');
  });
});

describe('precision mode in applyQualityFilter', () => {
  it('keeps strong findings and discards weak ones in precision mode', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 10,
        severity: 'high',
        confidence: 'high',
        title: 'Strong finding',
        body: 'The `processInput` function has a real bug.',
      },
      {
        path: 'src/bar.ts',
        line: 20,
        severity: 'medium',
        confidence: 'low',
        title: 'Weak finding',
        body: 'The `formatOutput` function might have an issue.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts', 'src/bar.ts']),
      precisionMode: true,
    });

    // high severity passes precision; medium+low confidence fails precision
    // But medium+low confidence first fails the confidence gate (pUseful=0.37 < 0.6 threshold)
    // So it's filtered by confidence before reaching precision
    expect(result.findings.some((f) => f.title === 'Strong finding')).toBe(true);
    expect(result.findings.some((f) => f.title === 'Weak finding')).toBe(false);
  });

  it('precision mode discards medium findings that lack verifier support and quality', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 10,
        severity: 'medium',
        confidence: 'medium',
        title: 'Medium-quality finding',
        body: 'The `validateInput` function has an edge case with `null`.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
      precisionMode: true,
    });

    // medium + medium confidence → pUseful = 0.69 < 0.7
    expect(result.findings).toHaveLength(0);
    expect(result.filterBreakdown.precision).toBe(1);
  });

  it('precision mode keeps finding with verifier support even if quality is low', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 10,
        severity: 'medium',
        confidence: 'medium',
        title: 'Verifier-confirmed finding',
        body: 'The `validateInput` function has a confirmed edge case with `null`.',
      },
    ];

    const verifierStatuses = new Map<
      number,
      'supported' | 'unsupported' | 'insufficient_evidence'
    >();
    verifierStatuses.set(0, 'supported');

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
      precisionMode: true,
      verifierStatuses,
    });

    expect(result.findings).toHaveLength(1);
    expect(result.filterBreakdown.precision).toBe(0);
  });

  it('precision mode stats are tracked in expanded diagnostics', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/a.ts',
        line: 10,
        severity: 'high',
        confidence: 'high',
        title: 'Strong bug',
        body: 'The `foo` function crashes.',
      },
      {
        path: 'src/b.ts',
        line: 20,
        severity: 'medium',
        confidence: 'medium',
        title: 'Moderate issue',
        body: 'The `bar` function has an edge case with `null`.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/a.ts', 'src/b.ts']),
      precisionMode: true,
    });

    expect(result.expandedDiagnostics).toBeDefined();
    expect(result.expandedDiagnostics!.precisionMode.enabled).toBe(true);
    expect(result.expandedDiagnostics!.precisionMode.discarded).toBe(1);
  });

  it('without precision mode, expanded diagnostics shows disabled', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/a.ts',
        line: 10,
        severity: 'high',
        confidence: 'high',
        title: 'Bug',
        body: 'The `foo` function crashes.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/a.ts']),
    });

    expect(result.expandedDiagnostics).toBeDefined();
    expect(result.expandedDiagnostics!.precisionMode.enabled).toBe(false);
    expect(result.expandedDiagnostics!.precisionMode.discarded).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Expanded filter diagnostics
// ---------------------------------------------------------------------------

describe('expanded filter diagnostics', () => {
  it('evidence-required rejections are tracked with titles and reasons', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 0,
        severity: 'medium',
        confidence: 'high',
        title: 'No evidence bug',
        body: 'There is a problem here.',
      },
    ];

    // Use insufficient_evidence verifier to pass actionability + evidence gates
    // but fail evidence-required gate (needs supported, line>0, backtick, or suggestion)
    const verifierStatuses = new Map<
      number,
      'supported' | 'unsupported' | 'insufficient_evidence'
    >();
    verifierStatuses.set(0, 'insufficient_evidence');

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
      verifierStatuses,
    });

    expect(result.expandedDiagnostics?.evidenceRequired.downgraded).toBe(1);
    expect(result.expandedDiagnostics?.evidenceRequired.rejections).toHaveLength(1);
    expect(result.expandedDiagnostics?.evidenceRequired.rejections[0]?.findingTitle).toBe(
      'No evidence bug',
    );
  });

  it('novelty gate matches are tracked with pattern details', () => {
    const findings: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 10,
        severity: 'medium',
        confidence: 'high',
        title: 'Unused variable found',
        body: 'The `temp` variable has an unused variable in scope.',
      },
    ];

    const result = applyQualityFilter(findings, {
      changedPaths: new Set(['src/foo.ts']),
      falsePositivePatterns: [
        {
          pattern: 'unused variable',
          category: 'maintainability',
          confidence: 0.85,
          lastSeenAt: '2026-04-01T00:00:00Z',
        },
      ],
    });

    expect(result.expandedDiagnostics?.noveltyGate.suppressed).toBe(1);
    expect(result.expandedDiagnostics?.noveltyGate.matches[0]?.matchedPattern).toBe(
      'unused variable',
    );
    expect(result.expandedDiagnostics?.noveltyGate.matches[0]?.confidence).toBe(0.85);
  });
});
