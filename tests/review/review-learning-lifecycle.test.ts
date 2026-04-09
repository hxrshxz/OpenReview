import { describe, expect, it } from 'vitest';

import {
  transitionState,
  computeEvidenceWeight,
  evaluateFreshness,
  detectContradiction,
  updateEvidence,
  classifyFeedbackStrength,
} from '../../src/review/review-learning-lifecycle.js';
import type {
  GovernedMemory,
  MemoryLifecycleState,
  EvidenceStrength,
  EvidenceCounts,
} from '../../src/review/contracts.js';

function createMemory(overrides: Partial<GovernedMemory> = {}): GovernedMemory {
  return {
    id: 'mem-1',
    kind: 'learned_preference',
    lifecycleState: 'provisional',
    evidenceStrength: 'medium',
    content: 'Prefer early returns over nested conditionals',
    scope: 'repo',
    createdAt: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-05T00:00:00.000Z',
    evidenceCounts: { strong: 0, medium: 2, weak: 1 },
    ...overrides,
  };
}

describe('transitionState', () => {
  describe('valid transitions', () => {
    it('transitions provisional to confirmed on confirm event', () => {
      expect(transitionState('provisional', 'confirm')).toBe('confirmed');
    });

    it('transitions provisional to contradicted on contradict event', () => {
      expect(transitionState('provisional', 'contradict')).toBe('contradicted');
    });

    it('transitions provisional to revoked on revoke event', () => {
      expect(transitionState('provisional', 'revoke')).toBe('revoked');
    });

    it('transitions confirmed to approved on approve event', () => {
      expect(transitionState('confirmed', 'approve')).toBe('approved');
    });

    it('transitions confirmed to contradicted on contradict event', () => {
      expect(transitionState('confirmed', 'contradict')).toBe('contradicted');
    });

    it('transitions confirmed to revoked on revoke event', () => {
      expect(transitionState('confirmed', 'revoke')).toBe('revoked');
    });

    it('transitions approved to contradicted on contradict event', () => {
      expect(transitionState('approved', 'contradict')).toBe('contradicted');
    });

    it('transitions approved to revoked on revoke event', () => {
      expect(transitionState('approved', 'revoke')).toBe('revoked');
    });

    it('transitions contradicted to confirmed on confirm event (re-evaluation)', () => {
      expect(transitionState('contradicted', 'confirm')).toBe('confirmed');
    });

    it('transitions contradicted to revoked on revoke event', () => {
      expect(transitionState('contradicted', 'revoke')).toBe('revoked');
    });

    it('transitions provisional to expired on expire event', () => {
      expect(transitionState('provisional', 'expire')).toBe('expired');
    });

    it('transitions confirmed to expired on expire event', () => {
      expect(transitionState('confirmed', 'expire')).toBe('expired');
    });

    it('transitions contradicted to expired on expire event', () => {
      expect(transitionState('contradicted', 'expire')).toBe('expired');
    });
  });

  describe('invalid transitions return current state', () => {
    it('returns current state for expired + confirm (terminal state)', () => {
      expect(transitionState('expired', 'confirm')).toBe('expired');
    });

    it('returns current state for revoked + confirm (terminal state)', () => {
      expect(transitionState('revoked', 'confirm')).toBe('revoked');
    });

    it('returns current state for revoked + contradict (terminal state)', () => {
      expect(transitionState('revoked', 'contradict')).toBe('revoked');
    });

    it('returns current state for expired + approve (terminal state)', () => {
      expect(transitionState('expired', 'approve')).toBe('expired');
    });

    it('returns current state for provisional + approve (must confirm first)', () => {
      expect(transitionState('provisional', 'approve')).toBe('provisional');
    });
  });
});

describe('computeEvidenceWeight', () => {
  it('returns strong when strong signals are present', () => {
    expect(computeEvidenceWeight({ strong: 1, medium: 0, weak: 0 })).toBe('strong');
  });

  it('returns strong when strong signals dominate despite many weak', () => {
    expect(computeEvidenceWeight({ strong: 1, medium: 0, weak: 10 })).toBe('strong');
  });

  it('returns medium when medium signals present but no strong', () => {
    expect(computeEvidenceWeight({ strong: 0, medium: 2, weak: 1 })).toBe('medium');
  });

  it('returns weak when only weak signals are present', () => {
    expect(computeEvidenceWeight({ strong: 0, medium: 0, weak: 5 })).toBe('weak');
  });

  it('returns weak when all counts are zero', () => {
    expect(computeEvidenceWeight({ strong: 0, medium: 0, weak: 0 })).toBe('weak');
  });

  it('returns strong when strong and medium signals are both present', () => {
    expect(computeEvidenceWeight({ strong: 2, medium: 3, weak: 0 })).toBe('strong');
  });

  it('returns medium for a single medium signal', () => {
    expect(computeEvidenceWeight({ strong: 0, medium: 1, weak: 0 })).toBe('medium');
  });
});

describe('evaluateFreshness', () => {
  const now = new Date('2026-04-08T00:00:00.000Z');

  it('returns fresh for a recently updated memory', () => {
    const memory = createMemory({
      updatedAt: '2026-04-07T00:00:00.000Z',
    });
    expect(evaluateFreshness(memory, now)).toBe('fresh');
  });

  it('returns stale for a memory not updated in a long time', () => {
    const memory = createMemory({
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(evaluateFreshness(memory, now)).toBe('stale');
  });

  it('returns expired for a memory past its expiresAt', () => {
    const memory = createMemory({
      updatedAt: '2026-03-01T00:00:00.000Z',
      expiresAt: '2026-04-01T00:00:00.000Z',
    });
    expect(evaluateFreshness(memory, now)).toBe('expired');
  });

  it('returns fresh for a static_rule regardless of age', () => {
    const memory = createMemory({
      kind: 'static_rule',
      updatedAt: '2025-01-01T00:00:00.000Z',
    });
    expect(evaluateFreshness(memory, now)).toBe('fresh');
  });

  it('returns expired for session_memory when updatedAt is old', () => {
    const memory = createMemory({
      kind: 'session_memory',
      updatedAt: '2026-04-06T00:00:00.000Z',
    });
    // Session memory expires quickly (within 24 hours)
    expect(evaluateFreshness(memory, now)).toBe('expired');
  });

  it('returns fresh for session_memory updated very recently', () => {
    const memory = createMemory({
      kind: 'session_memory',
      updatedAt: '2026-04-07T23:00:00.000Z',
    });
    expect(evaluateFreshness(memory, now)).toBe('fresh');
  });

  it('respects expiresAt even when updatedAt is recent', () => {
    const memory = createMemory({
      updatedAt: '2026-04-07T00:00:00.000Z',
      expiresAt: '2026-04-07T12:00:00.000Z',
    });
    expect(evaluateFreshness(memory, now)).toBe('expired');
  });

  it('uses current time when now is not provided', () => {
    const memory = createMemory({
      kind: 'static_rule',
      updatedAt: '2020-01-01T00:00:00.000Z',
    });
    // static_rule is always fresh
    expect(evaluateFreshness(memory)).toBe('fresh');
  });
});

describe('detectContradiction', () => {
  it('detects contradiction when same scope and overlapping content but different guidance', () => {
    const existing = createMemory({
      content: 'Always use async/await over .then() chains',
      scope: 'repo',
      kind: 'learned_preference',
    });
    const incoming = createMemory({
      id: 'mem-2',
      content: 'Prefer .then() chains over async/await for simple operations',
      scope: 'repo',
      kind: 'learned_preference',
    });
    expect(detectContradiction(existing, incoming)).toBe(true);
  });

  it('does not detect contradiction when scopes differ', () => {
    const existing = createMemory({
      content: 'Use strict null checks',
      scope: 'repo',
    });
    const incoming = createMemory({
      id: 'mem-2',
      content: 'Disable strict null checks for legacy code',
      scope: 'global',
    });
    expect(detectContradiction(existing, incoming)).toBe(false);
  });

  it('does not detect contradiction when content is unrelated', () => {
    const existing = createMemory({
      content: 'Use tabs for indentation',
      scope: 'repo',
    });
    const incoming = createMemory({
      id: 'mem-2',
      content: 'Add error handling for network calls',
      scope: 'repo',
    });
    expect(detectContradiction(existing, incoming)).toBe(false);
  });

  it('detects contradiction for suppression vs learned_preference on same topic', () => {
    const existing = createMemory({
      kind: 'suppression',
      content: 'Suppress: unused variable warnings in test files',
      scope: 'repo',
    });
    const incoming = createMemory({
      id: 'mem-2',
      kind: 'learned_preference',
      content: 'Flag unused variables in test files as warnings',
      scope: 'repo',
    });
    expect(detectContradiction(existing, incoming)).toBe(true);
  });

  it('does not detect contradiction for identical content (same guidance)', () => {
    const existing = createMemory({
      content: 'Use const over let when variable is not reassigned',
      scope: 'repo',
    });
    const incoming = createMemory({
      id: 'mem-2',
      content: 'Use const over let when variable is not reassigned',
      scope: 'repo',
    });
    expect(detectContradiction(existing, incoming)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// updateEvidence (Task 5)
// ---------------------------------------------------------------------------

describe('updateEvidence', () => {
  const NOW = new Date('2026-04-08T12:00:00.000Z');

  it('increments the appropriate evidence counter for a strong signal', () => {
    const memory = createMemory({ evidenceCounts: { strong: 0, medium: 2, weak: 1 } });
    const updated = updateEvidence(memory, 'strong', false, NOW);
    expect(updated.evidenceCounts.strong).toBe(1);
    expect(updated.evidenceCounts.medium).toBe(2);
    expect(updated.evidenceCounts.weak).toBe(1);
  });

  it('increments the appropriate evidence counter for a medium signal', () => {
    const memory = createMemory({ evidenceCounts: { strong: 0, medium: 0, weak: 0 } });
    const updated = updateEvidence(memory, 'medium', false, NOW);
    expect(updated.evidenceCounts.medium).toBe(1);
    expect(updated.evidenceCounts.strong).toBe(0);
    expect(updated.evidenceCounts.weak).toBe(0);
  });

  it('increments the appropriate evidence counter for a weak signal', () => {
    const memory = createMemory({ evidenceCounts: { strong: 0, medium: 0, weak: 3 } });
    const updated = updateEvidence(memory, 'weak', false, NOW);
    expect(updated.evidenceCounts.weak).toBe(4);
  });

  it('recomputes evidenceStrength after adding a strong signal', () => {
    const memory = createMemory({
      evidenceCounts: { strong: 0, medium: 2, weak: 1 },
      evidenceStrength: 'medium',
    });
    const updated = updateEvidence(memory, 'strong', false, NOW);
    expect(updated.evidenceStrength).toBe('strong');
  });

  it('transitions to contradicted when isContradiction is true', () => {
    const memory = createMemory({ lifecycleState: 'confirmed' });
    const updated = updateEvidence(memory, 'medium', true, NOW);
    expect(updated.lifecycleState).toBe('contradicted');
  });

  it('does not change lifecycle state when isContradiction is false', () => {
    const memory = createMemory({ lifecycleState: 'confirmed' });
    const updated = updateEvidence(memory, 'medium', false, NOW);
    expect(updated.lifecycleState).toBe('confirmed');
  });

  it('updates the updatedAt timestamp', () => {
    const memory = createMemory({ updatedAt: '2026-04-01T00:00:00.000Z' });
    const updated = updateEvidence(memory, 'weak', false, NOW);
    expect(updated.updatedAt).toBe('2026-04-08T12:00:00.000Z');
  });

  it('does not mutate the original memory object', () => {
    const memory = createMemory({ evidenceCounts: { strong: 0, medium: 0, weak: 0 } });
    updateEvidence(memory, 'strong', false, NOW);
    expect(memory.evidenceCounts.strong).toBe(0);
  });

  it('handles contradiction on terminal states gracefully (stays in current state)', () => {
    const memory = createMemory({ lifecycleState: 'expired' });
    const updated = updateEvidence(memory, 'strong', true, NOW);
    // expired is terminal, contradiction cannot transition out
    expect(updated.lifecycleState).toBe('expired');
    // but evidence counter still increments
    expect(updated.evidenceCounts.strong).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// classifyFeedbackStrength (Task 5)
// ---------------------------------------------------------------------------

describe('classifyFeedbackStrength', () => {
  it('returns strong for exact finding feedback with fingerprint, path, and line', () => {
    expect(
      classifyFeedbackStrength({
        findingFingerprint: 'abc123',
        findingPath: 'src/foo.ts',
        findingLine: 42,
      }),
    ).toBe('strong');
  });

  it('returns medium for path-scoped feedback without fingerprint', () => {
    expect(
      classifyFeedbackStrength({
        findingPath: 'src/foo.ts',
        findingLine: 42,
      }),
    ).toBe('medium');
  });

  it('returns medium for path-only feedback without line', () => {
    expect(
      classifyFeedbackStrength({
        findingPath: 'src/foo.ts',
      }),
    ).toBe('medium');
  });

  it('returns weak for generic repo-level feedback', () => {
    expect(classifyFeedbackStrength({})).toBe('weak');
  });

  it('returns weak when only fingerprint is present (no path)', () => {
    expect(
      classifyFeedbackStrength({
        findingFingerprint: 'abc123',
      }),
    ).toBe('weak');
  });
});
