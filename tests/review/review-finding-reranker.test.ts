import { describe, expect, it } from 'vitest';

import { rerankFindings } from '../../src/review/review-finding-reranker.js';
import type {
  RerankInput,
  ReviewFinding,
  DetailedSuppression,
  GovernedMemory,
} from '../../src/review/contracts.js';
import type { ExemplarRecord } from '../../src/storage/store.js';

// ---------------------------------------------------------------------------
// Factory helpers
// ---------------------------------------------------------------------------

function makeFinding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    path: 'src/app.ts',
    line: 10,
    severity: 'medium',
    title: 'unused variable',
    body: 'Variable `foo` is declared but never used.',
    ...overrides,
  };
}

function makeSuppression(overrides: Partial<DetailedSuppression> = {}): DetailedSuppression {
  return {
    id: 'sup-1',
    repoId: 'repo-1',
    reason: 'known false positive',
    actor: 'maintainer',
    scope: 'finding',
    status: 'active',
    createdAt: '2026-04-01T00:00:00Z',
    ...overrides,
  };
}

function makeMemory(overrides: Partial<GovernedMemory> = {}): GovernedMemory {
  return {
    id: 'mem-1',
    kind: 'learned_preference',
    lifecycleState: 'confirmed',
    evidenceStrength: 'strong',
    content: 'unused variable findings are usually false positives in this repo',
    scope: 'repo',
    createdAt: '2026-04-01T00:00:00Z',
    updatedAt: '2026-04-01T00:00:00Z',
    evidenceCounts: { strong: 1, medium: 0, weak: 0 },
    ...overrides,
  };
}

function makeExemplar(overrides: Partial<ExemplarRecord> = {}): ExemplarRecord {
  return {
    id: 'ex-1',
    repoId: 'repo-1',
    outcome: 'helpful',
    createdAt: '2026-04-01T00:00:00Z',
    title: 'unused variable',
    ...overrides,
  };
}

function makeInput(overrides: Partial<RerankInput> = {}): RerankInput {
  return {
    finding: makeFinding(),
    suppressions: [],
    memories: [],
    exemplars: [],
    baseScore: 1.0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('rerankFindings', () => {
  // -----------------------------------------------------------------------
  // Step 1: Exact finding suppression
  // -----------------------------------------------------------------------

  describe('exact finding suppression', () => {
    it('marks a finding as suppressed when an active finding-scope suppression matches by title', () => {
      const results = rerankFindings([
        makeInput({
          suppressions: [
            makeSuppression({ scope: 'finding', title: 'unused variable', status: 'active' }),
          ],
        }),
      ]);

      expect(results).toHaveLength(1);
      expect(results[0]!.suppressed).toBe(true);
      expect(results[0]!.adjustments).toEqual([
        expect.objectContaining({ source: 'exact_suppression', delta: 0 }),
      ]);
    });

    it('does not suppress when the suppression scope is not finding', () => {
      const results = rerankFindings([
        makeInput({
          suppressions: [
            makeSuppression({ scope: 'baseline', title: 'unused variable', status: 'active' }),
          ],
        }),
      ]);

      expect(results[0]!.suppressed).toBe(false);
    });

    it('does not suppress when the suppression status is not active', () => {
      const results = rerankFindings([
        makeInput({
          suppressions: [
            makeSuppression({ scope: 'finding', title: 'unused variable', status: 'expired' }),
          ],
        }),
      ]);

      expect(results[0]!.suppressed).toBe(false);
    });

    it('suppresses by fingerprint when suppression has fingerprint but no title', () => {
      const results = rerankFindings([
        makeInput({
          suppressions: [
            makeSuppression({
              scope: 'finding',
              fingerprint: 'abc123',
              status: 'active',
            }),
          ],
        }),
      ]);

      expect(results[0]!.suppressed).toBe(true);
    });
  });

  // -----------------------------------------------------------------------
  // Step 2: Baseline/pattern suppression adjustment
  // -----------------------------------------------------------------------

  describe('baseline and pattern suppression penalty', () => {
    it('applies -0.3 penalty for an active baseline suppression', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          suppressions: [makeSuppression({ scope: 'baseline', status: 'active' })],
        }),
      ]);

      expect(results[0]!.suppressed).toBe(false);
      expect(results[0]!.finalScore).toBeCloseTo(0.7);
      expect(results[0]!.adjustments).toEqual([
        expect.objectContaining({ source: 'baseline_suppression', delta: -0.3 }),
      ]);
    });

    it('applies -0.3 penalty for an active pattern suppression matching by category', () => {
      const results = rerankFindings([
        makeInput({
          finding: makeFinding({ title: 'unused variable in module' }),
          baseScore: 1.0,
          suppressions: [
            makeSuppression({ scope: 'pattern', category: 'unused variable', status: 'active' }),
          ],
        }),
      ]);

      expect(results[0]!.suppressed).toBe(false);
      expect(results[0]!.finalScore).toBeCloseTo(0.7);
      expect(results[0]!.adjustments).toEqual([
        expect.objectContaining({ source: 'pattern_suppression', delta: -0.3 }),
      ]);
    });

    it('applies pattern penalty when pathPattern matches the finding path', () => {
      const results = rerankFindings([
        makeInput({
          finding: makeFinding({ path: 'src/utils/helpers.ts' }),
          baseScore: 1.0,
          suppressions: [
            makeSuppression({
              scope: 'pattern',
              pathPattern: 'src/utils/**',
              status: 'active',
            }),
          ],
        }),
      ]);

      expect(results[0]!.finalScore).toBeCloseTo(0.7);
    });

    it('does not apply baseline penalty when finding is already suppressed by exact match', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          suppressions: [
            makeSuppression({ scope: 'finding', title: 'unused variable', status: 'active' }),
            makeSuppression({ scope: 'baseline', status: 'active' }),
          ],
        }),
      ]);

      // Exact suppression wins; no baseline penalty applied
      expect(results[0]!.suppressed).toBe(true);
      expect(results[0]!.finalScore).toBe(1.0);
      expect(results[0]!.adjustments).toHaveLength(1);
      expect(results[0]!.adjustments[0]).toEqual(
        expect.objectContaining({ source: 'exact_suppression' }),
      );
    });
  });

  // -----------------------------------------------------------------------
  // Step 3: Learned memory boost/demotion
  // -----------------------------------------------------------------------

  describe('learned memory adjustments', () => {
    it('boosts score by +0.1 for a confirmed learned_preference with content overlap', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          memories: [makeMemory()],
        }),
      ]);

      expect(results[0]!.finalScore).toBeCloseTo(1.1);
      expect(results[0]!.adjustments).toEqual([
        expect.objectContaining({ source: 'learned_memory', delta: 0.1 }),
      ]);
    });

    it('demotes score by -0.1 for a contradicted learned_preference', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          memories: [makeMemory({ lifecycleState: 'contradicted' })],
        }),
      ]);

      expect(results[0]!.finalScore).toBeCloseTo(0.9);
      expect(results[0]!.adjustments).toEqual([
        expect.objectContaining({ source: 'learned_memory', delta: -0.1 }),
      ]);
    });

    it('skips revoked and expired memories', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          memories: [
            makeMemory({ lifecycleState: 'revoked' }),
            makeMemory({ id: 'mem-2', lifecycleState: 'expired' }),
          ],
        }),
      ]);

      expect(results[0]!.finalScore).toBe(1.0);
      expect(results[0]!.adjustments).toHaveLength(0);
    });

    it('skips non-learned_preference kinds', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          memories: [makeMemory({ kind: 'static_rule' })],
        }),
      ]);

      expect(results[0]!.finalScore).toBe(1.0);
    });

    it('skips memories that do not overlap with the finding', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          memories: [makeMemory({ content: 'database connection timeout handling' })],
        }),
      ]);

      expect(results[0]!.finalScore).toBe(1.0);
    });
  });

  // -----------------------------------------------------------------------
  // Step 4: Exemplar similarity adjustments
  // -----------------------------------------------------------------------

  describe('exemplar similarity adjustments', () => {
    it('boosts score by +0.15 for a helpful exemplar with matching title', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          exemplars: [makeExemplar({ outcome: 'helpful', title: 'unused variable' })],
        }),
      ]);

      expect(results[0]!.finalScore).toBeCloseTo(1.15);
      expect(results[0]!.adjustments).toEqual([
        expect.objectContaining({ source: 'exemplar', delta: 0.15 }),
      ]);
    });

    it('demotes score by -0.2 for a false_positive exemplar with matching title', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          exemplars: [makeExemplar({ outcome: 'false_positive', title: 'unused variable' })],
        }),
      ]);

      expect(results[0]!.finalScore).toBeCloseTo(0.8);
      expect(results[0]!.adjustments).toEqual([
        expect.objectContaining({ source: 'exemplar', delta: -0.2 }),
      ]);
    });

    it('skips exemplars with outcome "published" (no signal)', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          exemplars: [makeExemplar({ outcome: 'published', title: 'unused variable' })],
        }),
      ]);

      expect(results[0]!.finalScore).toBe(1.0);
      expect(results[0]!.adjustments).toHaveLength(0);
    });

    it('skips exemplars with no title overlap', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          exemplars: [makeExemplar({ outcome: 'helpful', title: 'SQL injection risk' })],
        }),
      ]);

      expect(results[0]!.finalScore).toBe(1.0);
    });
  });

  // -----------------------------------------------------------------------
  // Step 5: Combined signals and ordering
  // -----------------------------------------------------------------------

  describe('combined signals', () => {
    it('strong learned memory outranks weak exemplar when they disagree', () => {
      // Memory says boost (unused variable is a real issue), exemplar says demote (false positive)
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          memories: [makeMemory()], // +0.1
          exemplars: [makeExemplar({ outcome: 'false_positive', title: 'unused variable' })], // -0.2
        }),
      ]);

      // Net effect: 1.0 + 0.1 - 0.2 = 0.9
      expect(results[0]!.finalScore).toBeCloseTo(0.9);
      expect(results[0]!.adjustments).toHaveLength(2);
    });

    it('stacks multiple exemplar adjustments', () => {
      const results = rerankFindings([
        makeInput({
          baseScore: 1.0,
          exemplars: [
            makeExemplar({ id: 'ex-1', outcome: 'helpful', title: 'unused variable' }),
            makeExemplar({ id: 'ex-2', outcome: 'helpful', title: 'unused variable check' }),
          ],
        }),
      ]);

      // Both match via content overlap; +0.15 + 0.15 = +0.30
      expect(results[0]!.finalScore).toBeCloseTo(1.3);
    });
  });

  // -----------------------------------------------------------------------
  // Sorting
  // -----------------------------------------------------------------------

  describe('stable sorting', () => {
    it('sorts suppressed findings to the end', () => {
      const results = rerankFindings([
        makeInput({
          finding: makeFinding({ title: 'suppressed issue', line: 1 }),
          baseScore: 2.0,
          suppressions: [
            makeSuppression({ scope: 'finding', title: 'suppressed issue', status: 'active' }),
          ],
        }),
        makeInput({
          finding: makeFinding({ title: 'normal issue', line: 5 }),
          baseScore: 0.5,
        }),
      ]);

      expect(results[0]!.finding.title).toBe('normal issue');
      expect(results[0]!.suppressed).toBe(false);
      expect(results[1]!.finding.title).toBe('suppressed issue');
      expect(results[1]!.suppressed).toBe(true);
    });

    it('sorts by finalScore descending', () => {
      const results = rerankFindings([
        makeInput({
          finding: makeFinding({ title: 'low priority', line: 1 }),
          baseScore: 0.5,
        }),
        makeInput({
          finding: makeFinding({ title: 'high priority', line: 2 }),
          baseScore: 1.5,
        }),
      ]);

      expect(results[0]!.finding.title).toBe('high priority');
      expect(results[1]!.finding.title).toBe('low priority');
    });

    it('breaks ties by severity (more severe first)', () => {
      const results = rerankFindings([
        makeInput({
          finding: makeFinding({ title: 'low sev', severity: 'low', line: 1 }),
          baseScore: 1.0,
        }),
        makeInput({
          finding: makeFinding({ title: 'high sev', severity: 'high', line: 2 }),
          baseScore: 1.0,
        }),
      ]);

      expect(results[0]!.finding.title).toBe('high sev');
      expect(results[1]!.finding.title).toBe('low sev');
    });

    it('breaks severity ties by line number (lower line first)', () => {
      const results = rerankFindings([
        makeInput({
          finding: makeFinding({ title: 'later', severity: 'medium', line: 50 }),
          baseScore: 1.0,
        }),
        makeInput({
          finding: makeFinding({ title: 'earlier', severity: 'medium', line: 10 }),
          baseScore: 1.0,
        }),
      ]);

      expect(results[0]!.finding.title).toBe('earlier');
      expect(results[1]!.finding.title).toBe('later');
    });

    it('is deterministic across repeated calls with same input', () => {
      const inputs: RerankInput[] = [
        makeInput({
          finding: makeFinding({ title: 'a', severity: 'high', line: 10 }),
          baseScore: 1.0,
        }),
        makeInput({
          finding: makeFinding({ title: 'b', severity: 'medium', line: 5 }),
          baseScore: 1.2,
        }),
        makeInput({
          finding: makeFinding({ title: 'c', severity: 'critical', line: 1 }),
          baseScore: 0.8,
        }),
      ];

      const first = rerankFindings(inputs);
      const second = rerankFindings(inputs);

      expect(first.map((r) => r.finding.title)).toEqual(second.map((r) => r.finding.title));
      expect(first.map((r) => r.finalScore)).toEqual(second.map((r) => r.finalScore));
    });
  });

  // -----------------------------------------------------------------------
  // Edge cases
  // -----------------------------------------------------------------------

  describe('edge cases', () => {
    it('handles empty input array', () => {
      const results = rerankFindings([]);
      expect(results).toEqual([]);
    });

    it('returns unchanged score when no signals match', () => {
      const results = rerankFindings([makeInput({ baseScore: 0.75 })]);
      expect(results[0]!.finalScore).toBe(0.75);
      expect(results[0]!.adjustments).toHaveLength(0);
      expect(results[0]!.suppressed).toBe(false);
    });

    it('preserves the original finding reference in results', () => {
      const finding = makeFinding({ title: 'specific finding' });
      const results = rerankFindings([makeInput({ finding })]);
      expect(results[0]!.finding).toBe(finding);
    });
  });
});
