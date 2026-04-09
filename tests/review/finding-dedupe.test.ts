import { describe, expect, it } from 'vitest';

import type { ReviewFinding } from '../../src/review/contracts.js';
import { deduplicateFindings } from '../../src/review/finding-dedupe.js';

function makeFinding(
  overrides: Partial<ReviewFinding> &
    Pick<ReviewFinding, 'path' | 'line' | 'severity' | 'title' | 'body'>,
): ReviewFinding {
  return {
    path: overrides.path,
    line: overrides.line,
    severity: overrides.severity,
    title: overrides.title,
    body: overrides.body,
    ...(overrides.confidence ? { confidence: overrides.confidence } : {}),
    ...(overrides.suggestion ? { suggestion: overrides.suggestion } : {}),
    ...(overrides.owaspCategory ? { owaspCategory: overrides.owaspCategory } : {}),
    ...(overrides.cweId ? { cweId: overrides.cweId } : {}),
  };
}

describe('deduplicateFindings', () => {
  // --- Same-file same-line duplicates ---

  it('collapses same-file same-line duplicates with similar titles', () => {
    const findings = [
      makeFinding({
        path: 'src/auth.ts',
        line: 42,
        severity: 'high',
        title: 'Missing null check',
        body: 'The `user` object may be null here.',
      }),
      makeFinding({
        path: 'src/auth.ts',
        line: 42,
        severity: 'medium',
        title: 'Missing null check on user',
        body: 'The `user` reference may be null.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(1);
    expect(result.deduped).toBe(1);
    // Higher severity should be the representative
    expect(result.kept[0]!.severity).toBe('high');
    expect(result.clusters).toHaveLength(1);
    expect(result.clusters[0]!.size).toBe(2);
    expect(result.clusters[0]!.duplicates).toHaveLength(1);
  });

  // --- Similar titles in nearby lines ---

  it('collapses findings with similar titles in nearby lines (±10)', () => {
    const findings = [
      makeFinding({
        path: 'src/db.ts',
        line: 50,
        severity: 'medium',
        title: 'Unhandled error in query',
        body: 'The `executeQuery` call has no error handling.',
      }),
      makeFinding({
        path: 'src/db.ts',
        line: 55,
        severity: 'medium',
        title: 'Unhandled error in database query',
        body: 'The `executeQuery` function lacks error handling.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(1);
    expect(result.deduped).toBe(1);
    // Lower line number wins when severity and confidence are equal
    expect(result.kept[0]!.line).toBe(50);
  });

  // --- Findings in different files NOT collapsed ---

  it('does NOT collapse findings in different files', () => {
    const findings = [
      makeFinding({
        path: 'src/auth.ts',
        line: 42,
        severity: 'high',
        title: 'Missing null check',
        body: 'The `user` object may be null.',
      }),
      makeFinding({
        path: 'src/payment.ts',
        line: 42,
        severity: 'high',
        title: 'Missing null check',
        body: 'The `user` object may be null.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(2);
    expect(result.deduped).toBe(0);
  });

  // --- Findings far apart in same file NOT collapsed ---

  it('does NOT collapse findings far apart in the same file (>10 lines)', () => {
    const findings = [
      makeFinding({
        path: 'src/auth.ts',
        line: 10,
        severity: 'medium',
        title: 'Missing null check',
        body: 'The `session` may be null.',
      }),
      makeFinding({
        path: 'src/auth.ts',
        line: 100,
        severity: 'medium',
        title: 'Missing null check',
        body: 'The `token` may be null.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(2);
    expect(result.deduped).toBe(0);
  });

  // --- Representative selection logic ---

  it('picks highest severity as representative', () => {
    const findings = [
      makeFinding({
        path: 'src/api.ts',
        line: 20,
        severity: 'low',
        title: 'Error handling issue',
        body: 'The `fetchData` call is unprotected.',
      }),
      makeFinding({
        path: 'src/api.ts',
        line: 22,
        severity: 'critical',
        title: 'Error handling issue in fetch',
        body: 'The `fetchData` call is unprotected and crashes the server.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(1);
    expect(result.kept[0]!.severity).toBe('critical');
  });

  it('picks highest confidence when severity is equal', () => {
    const findings = [
      makeFinding({
        path: 'src/api.ts',
        line: 20,
        severity: 'medium',
        confidence: 'low',
        title: 'Missing error handling',
        body: 'The `fetchData` call lacks error handling.',
      }),
      makeFinding({
        path: 'src/api.ts',
        line: 22,
        severity: 'medium',
        confidence: 'high',
        title: 'Missing error handling in fetch',
        body: 'The `fetchData` function lacks error handling.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(1);
    expect(result.kept[0]!.confidence).toBe('high');
  });

  // --- Security findings with different CWEs NOT collapsed ---

  it('does NOT collapse security findings with different CWE IDs', () => {
    const findings = [
      makeFinding({
        path: 'src/auth.ts',
        line: 42,
        severity: 'high',
        title: 'SQL injection',
        body: 'User input reaches SQL query.',
        cweId: 'CWE-89',
      }),
      makeFinding({
        path: 'src/auth.ts',
        line: 45,
        severity: 'high',
        title: 'XSS vulnerability',
        body: 'User input reaches HTML output.',
        cweId: 'CWE-79',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(2);
    expect(result.deduped).toBe(0);
  });

  it('does NOT collapse findings with different OWASP categories', () => {
    const findings = [
      makeFinding({
        path: 'src/auth.ts',
        line: 42,
        severity: 'high',
        title: 'Injection vulnerability',
        body: 'Unsanitized input.',
        owaspCategory: 'A03:2021-Injection',
      }),
      makeFinding({
        path: 'src/auth.ts',
        line: 45,
        severity: 'high',
        title: 'Access control issue',
        body: 'Broken access control.',
        owaspCategory: 'A01:2021-Broken-Access-Control',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(2);
    expect(result.deduped).toBe(0);
  });

  // --- Single finding passes through unchanged ---

  it('single finding passes through unchanged', () => {
    const finding = makeFinding({
      path: 'src/app.ts',
      line: 10,
      severity: 'medium',
      title: 'Potential issue',
      body: 'The `handler` function may fail.',
    });

    const result = deduplicateFindings([finding]);

    expect(result.kept).toHaveLength(1);
    expect(result.kept[0]).toBe(finding);
    expect(result.deduped).toBe(0);
    expect(result.clusters).toHaveLength(1);
    expect(result.clusters[0]!.size).toBe(1);
    expect(result.clusters[0]!.duplicates).toHaveLength(0);
  });

  // --- Empty array ---

  it('empty array returns empty result', () => {
    const result = deduplicateFindings([]);

    expect(result.kept).toHaveLength(0);
    expect(result.deduped).toBe(0);
    expect(result.clusters).toHaveLength(0);
  });

  // --- Cluster info returned correctly ---

  it('cluster info includes representative, duplicates, key, and size', () => {
    const findings = [
      makeFinding({
        path: 'src/auth.ts',
        line: 42,
        severity: 'high',
        confidence: 'high',
        title: 'Missing null check',
        body: 'The `user` object may be null here.',
      }),
      makeFinding({
        path: 'src/auth.ts',
        line: 43,
        severity: 'medium',
        confidence: 'medium',
        title: 'Missing null check on user object',
        body: 'The `user` reference may be null.',
      }),
      makeFinding({
        path: 'src/auth.ts',
        line: 44,
        severity: 'low',
        confidence: 'low',
        title: 'Null check missing for user',
        body: 'The `user` variable may be null.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(1);
    expect(result.clusters).toHaveLength(1);

    const cluster = result.clusters[0]!;
    expect(cluster.representative.severity).toBe('high');
    expect(cluster.duplicates).toHaveLength(2);
    expect(cluster.size).toBe(3);
    expect(cluster.clusterKey).toBeTruthy();
    expect(result.deduped).toBe(2);
  });

  // --- Distinct findings in same file NOT collapsed ---

  it('does NOT collapse findings with different root causes in same file', () => {
    const findings = [
      makeFinding({
        path: 'src/auth.ts',
        line: 42,
        severity: 'high',
        title: 'SQL injection via user input',
        body: 'The `query` function receives unsanitized user input from the request body.',
      }),
      makeFinding({
        path: 'src/auth.ts',
        line: 45,
        severity: 'high',
        title: 'Missing rate limiting on login endpoint',
        body: 'The `loginHandler` accepts unlimited login attempts without rate limiting.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(2);
    expect(result.deduped).toBe(0);
  });

  // --- Multiple clusters in same file ---

  it('handles multiple distinct clusters in the same file', () => {
    const findings = [
      // Cluster 1: null checks near line 10
      makeFinding({
        path: 'src/api.ts',
        line: 10,
        severity: 'medium',
        title: 'Missing null check',
        body: 'The `data` may be null.',
      }),
      makeFinding({
        path: 'src/api.ts',
        line: 12,
        severity: 'medium',
        title: 'Missing null check on data',
        body: 'The `data` variable may be null.',
      }),
      // Cluster 2: error handling near line 80
      makeFinding({
        path: 'src/api.ts',
        line: 80,
        severity: 'high',
        title: 'Unhandled promise rejection',
        body: 'The `fetch` call has no catch handler.',
      }),
      makeFinding({
        path: 'src/api.ts',
        line: 82,
        severity: 'high',
        title: 'Unhandled promise rejection in fetch',
        body: 'The `fetch` function has no catch handler.',
      }),
    ];

    const result = deduplicateFindings(findings);

    expect(result.kept).toHaveLength(2);
    expect(result.deduped).toBe(2);
    expect(result.clusters).toHaveLength(2);
  });
});
