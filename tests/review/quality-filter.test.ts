import { describe, expect, it } from 'vitest';

import type { ReviewFinding } from '../../src/review/contracts.js';
import { applyQualityFilter } from '../../src/review/quality-filter.js';

function makeFinding(
  overrides: Partial<ReviewFinding> & Pick<ReviewFinding, 'severity'>,
): ReviewFinding {
  return {
    path: 'src/example.ts',
    line: 10,
    title: 'Test finding',
    body: 'Test body',
    ...overrides,
  };
}

describe('applyQualityFilter', () => {
  // --- Confidence gating ---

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

  it('high severity findings pass unless posting score is below threshold', () => {
    const findings = [
      makeFinding({ severity: 'high', confidence: 'low' }), // 0.3 * 0.85 = 0.255 < 0.3 → filtered
      makeFinding({ severity: 'high', confidence: 'medium' }), // 0.6 * 0.85 = 0.51 ≥ 0.3 → pass
      makeFinding({ severity: 'high', confidence: 'high' }), // 1.0 * 0.85 = 0.85 ≥ 0.3 → pass
      makeFinding({ severity: 'high' }), // 0.6 * 0.85 = 0.51 ≥ 0.3 → pass (no conf defaults to 0.6 for high)
    ];

    const result = applyQualityFilter(findings);

    expect(result.findings).toHaveLength(3);
    expect(result.filtered).toBe(1);
    expect(result.filterBreakdown.confidence).toBe(1);
  });

  it('medium severity findings need medium+ confidence', () => {
    const findings = [
      makeFinding({ severity: 'medium', confidence: 'high' }),
      makeFinding({ severity: 'medium', confidence: 'medium' }),
      makeFinding({ severity: 'medium', confidence: 'low' }),
      makeFinding({ severity: 'medium' }), // no confidence — should be filtered
    ];

    const result = applyQualityFilter(findings);

    // high (rank 0 < gate 2) ✓, medium (rank 1 < gate 2) ✓, low (rank 2 < gate 2) ✗, none → filtered
    expect(result.findings).toHaveLength(2);
    expect(result.findings.map((f) => f.confidence)).toEqual(['high', 'medium']);
    expect(result.filterBreakdown.confidence).toBe(2);
  });

  it('low severity findings need high confidence', () => {
    const findings = [
      makeFinding({ severity: 'low', confidence: 'high' }),
      makeFinding({ severity: 'low', confidence: 'medium' }),
      makeFinding({ severity: 'low', confidence: 'low' }),
      makeFinding({ severity: 'low' }), // no confidence
    ];

    const result = applyQualityFilter(findings);

    // high (rank 0 < gate 1) ✓, medium (rank 1 < gate 1) ✗, low (rank 2 < gate 1) ✗, none → filtered
    expect(result.findings).toHaveLength(1);
    expect(result.findings.map((f) => f.confidence)).toEqual(['high']);
    expect(result.filterBreakdown.confidence).toBe(3);
  });

  it('nit findings are filtered even with high confidence (score below threshold)', () => {
    const findings = [
      makeFinding({ severity: 'nit', confidence: 'high' }), // 1.0 * 0.2 = 0.2 < 0.3 → filtered
      makeFinding({ severity: 'nit', confidence: 'medium' }), // 0.6 * 0.2 = 0.12 < 0.3 → filtered
      makeFinding({ severity: 'nit', confidence: 'low' }), // 0.3 * 0.2 = 0.06 < 0.3 → filtered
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
      makeFinding({ severity: 'nit', confidence: 'high' }), // 0.2 < 0.3 → confidence filtered first
    ];

    const result = applyQualityFilter(findings, { minSeverity: 'high' });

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
      makeFinding({ severity: 'nit', confidence: 'high' }), // 0.2 < 0.3 → confidence filtered
    ];

    const result = applyQualityFilter(findings, { minSeverity: 'nit' });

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
      severity: 0,
      capped: 0,
    });
  });

  it('filter count is reported correctly across all filter stages', () => {
    const findings = [
      // Survives all filters
      makeFinding({ severity: 'critical', confidence: 'high' }),
      // Filtered by confidence (medium severity, low confidence → 0.3 * 0.6 = 0.18 < 0.3)
      makeFinding({ severity: 'medium', confidence: 'low' }),
      // Filtered by noise (medium severity, high confidence → 0.6 ≥ 0.3, passes confidence, but noisy title)
      makeFinding({
        severity: 'medium',
        confidence: 'high',
        title: 'Consider adding error handling',
      }),
      // Filtered by confidence (nit, high confidence → 1.0 * 0.2 = 0.2 < 0.3)
      makeFinding({ severity: 'nit', confidence: 'high', title: 'Real issue' }),
    ];

    const result = applyQualityFilter(findings, { minSeverity: 'medium' });

    expect(result.findings).toHaveLength(1);
    expect(result.filtered).toBe(3);
    // medium+low and nit+high both filtered by confidence
    expect(result.filterBreakdown.confidence).toBe(2);
    expect(result.filterBreakdown.noise).toBe(1);
    expect(result.filterBreakdown.severity).toBe(0);
  });
});
