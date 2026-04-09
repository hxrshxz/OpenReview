import { describe, expect, it } from 'vitest';

import type { ReviewFinding } from '../../src/review/contracts.js';
import {
  computePublicationBudget,
  type PublicationBudgetContext,
} from '../../src/review/publication-budget.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

function makeContext(overrides: Partial<PublicationBudgetContext> = {}): PublicationBudgetContext {
  return {
    clusterCount: 5,
    severityMix: {},
    verifierSupport: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('computePublicationBudget', () => {
  it('returns empty plan for empty findings', () => {
    const plan = computePublicationBudget([], makeContext());
    expect(plan.selected).toHaveLength(0);
    expect(plan.overflow).toHaveLength(0);
    expect(plan.overflowSummary).toBe('');
    expect(plan.softBudget).toBeGreaterThanOrEqual(3);
    expect(plan.hardMax).toBe(12);
  });

  it('keeps all findings when count is within base budget', () => {
    const findings = Array.from({ length: 4 }, (_, i) =>
      makeFinding({ severity: 'medium', title: `Finding ${i}`, line: i + 1 }),
    );
    const plan = computePublicationBudget(findings, makeContext({ clusterCount: 5 }));
    expect(plan.selected).toHaveLength(4);
    expect(plan.overflow).toHaveLength(0);
    expect(plan.overflowSummary).toBe('');
  });

  it('base budget is capped at min(clusterCount, 7)', () => {
    // 10 clusters → base budget = 7, but with no severity boost stays at 7
    const findings = Array.from({ length: 9 }, (_, i) =>
      makeFinding({ severity: 'medium', title: `Finding ${i}`, line: i + 1 }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({ clusterCount: 10, severityMix: {} }),
    );
    // Base is min(10, 7) = 7, no severity boost, no verifier boost
    expect(plan.softBudget).toBe(7);
    expect(plan.selected).toHaveLength(7);
    expect(plan.overflow).toHaveLength(2);
  });

  it('severity boost: +1 per critical, +0.5 per high', () => {
    const findings = Array.from({ length: 10 }, (_, i) =>
      makeFinding({
        severity: i < 2 ? 'critical' : i < 4 ? 'high' : 'medium',
        title: `Finding ${i}`,
        line: i + 1,
      }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({
        clusterCount: 5,
        severityMix: { critical: 2, high: 2, medium: 6 },
      }),
    );
    // Base: min(5, 7) = 5
    // Severity boost: 2*1 + 2*0.5 = 3
    // Total: 5 + 3 = 8
    expect(plan.softBudget).toBe(8);
    expect(plan.selected).toHaveLength(8);
    expect(plan.overflow).toHaveLength(2);
  });

  it('verifier boost: +1 when >50% supported', () => {
    const findings = Array.from({ length: 6 }, (_, i) =>
      makeFinding({ severity: 'medium', title: `Finding ${i}`, line: i + 1 }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({ clusterCount: 4, verifierSupport: 0.6 }),
    );
    // Base: min(4, 7) = 4, verifier boost: +1 = 5
    expect(plan.softBudget).toBe(5);
    expect(plan.selected).toHaveLength(5);
  });

  it('enforces softBudget floor of 3', () => {
    const findings = Array.from({ length: 5 }, (_, i) =>
      makeFinding({ severity: 'low', title: `Finding ${i}`, line: i + 1 }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({ clusterCount: 1, severityMix: { low: 5 } }),
    );
    // Base: min(1, 7) = 1, no boost → floor to 3
    expect(plan.softBudget).toBe(3);
    expect(plan.selected).toHaveLength(3);
  });

  it('enforces hardMax of 12', () => {
    const findings = Array.from({ length: 20 }, (_, i) =>
      makeFinding({
        severity: 'critical',
        title: `Finding ${i}`,
        line: i + 1,
      }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({
        clusterCount: 20,
        severityMix: { critical: 20 },
        verifierSupport: 1.0,
      }),
    );
    // Base: min(20, 7) = 7, severity: 20*1 = 20, verifier: 1 → 28, capped to 12
    expect(plan.softBudget).toBe(12);
    expect(plan.hardMax).toBe(12);
    expect(plan.selected).toHaveLength(12);
    expect(plan.overflow).toHaveLength(8);
  });

  it('sorts selected findings by severity desc → confidence desc → line asc', () => {
    const findings = [
      makeFinding({ severity: 'low', confidence: 'high', title: 'Low A', line: 1 }),
      makeFinding({ severity: 'critical', confidence: 'medium', title: 'Critical A', line: 50 }),
      makeFinding({ severity: 'medium', confidence: 'high', title: 'Medium A', line: 5 }),
      makeFinding({ severity: 'high', confidence: 'low', title: 'High A', line: 30 }),
      makeFinding({ severity: 'medium', confidence: 'low', title: 'Medium B', line: 10 }),
    ];
    const plan = computePublicationBudget(
      findings,
      makeContext({ clusterCount: 5, severityMix: { critical: 1, high: 1, medium: 2, low: 1 } }),
    );
    const selectedTitles = plan.selected.map((f) => f.title);
    expect(selectedTitles[0]).toBe('Critical A');
    expect(selectedTitles[1]).toBe('High A');
    // Two medium findings: high confidence first
    expect(selectedTitles[2]).toBe('Medium A');
    expect(selectedTitles[3]).toBe('Medium B');
    expect(selectedTitles[4]).toBe('Low A');
  });

  it('builds overflow summary with severity breakdown', () => {
    const findings = Array.from({ length: 10 }, (_, i) =>
      makeFinding({
        severity: i < 3 ? 'high' : i < 7 ? 'medium' : 'low',
        title: `Finding ${i}`,
        line: i + 1,
      }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({ clusterCount: 4, severityMix: { high: 3, medium: 4, low: 3 } }),
    );
    // Budget is small enough that there will be overflow
    if (plan.overflow.length > 0) {
      expect(plan.overflowSummary).toContain('additional finding(s) available');
      // Should contain at least one severity label
      expect(plan.overflowSummary).toMatch(/\d+ (?:critical|high|medium|low|nit)/);
    }
  });

  it('no overflow summary when all findings fit within budget', () => {
    const findings = [
      makeFinding({ severity: 'high', title: 'Finding A', line: 1 }),
      makeFinding({ severity: 'medium', title: 'Finding B', line: 2 }),
    ];
    const plan = computePublicationBudget(findings, makeContext({ clusterCount: 3 }));
    expect(plan.overflow).toHaveLength(0);
    expect(plan.overflowSummary).toBe('');
  });

  it('keeps more than 7 findings when there are clearly distinct high-severity root causes', () => {
    const findings = Array.from({ length: 10 }, (_, i) =>
      makeFinding({
        severity: i < 4 ? 'critical' : 'high',
        confidence: 'high',
        title: `Distinct finding ${i}`,
        line: i * 10,
      }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({
        clusterCount: 10,
        severityMix: { critical: 4, high: 6 },
        verifierSupport: 0.8,
      }),
    );
    // Base: 7, severity: 4*1 + 6*0.5 = 7, verifier: 1 → 15, capped to 12
    expect(plan.softBudget).toBe(12);
    expect(plan.selected.length).toBeGreaterThan(7);
  });

  it('keeps fewer findings when cluster count is low', () => {
    const findings = Array.from({ length: 8 }, (_, i) =>
      makeFinding({
        severity: 'medium',
        title: `Finding ${i}`,
        line: i + 1,
      }),
    );
    const plan = computePublicationBudget(
      findings,
      makeContext({ clusterCount: 2, severityMix: { medium: 8 } }),
    );
    // Base: min(2, 7) = 2, no boost → floor to 3
    expect(plan.softBudget).toBe(3);
    expect(plan.selected).toHaveLength(3);
    expect(plan.overflow).toHaveLength(5);
  });
});
