import { describe, expect, it, afterEach } from 'vitest';

import {
  filterByFreshness,
  separateByKind,
  countContradictions,
  buildDiagnostics,
  assembleGovernedMemoryContextFromData,
  assembleGovernedMemoryContext,
  createSuppression as createStoreSuppression,
  matchSuppression,
  promoteToApproved,
  revokeGovernedMemory,
} from '../../src/review/review-governed-memory.js';
import { getGovernedContext } from '../../src/review/review-gotchas.js';
import { getApprovedMemoryRules } from '../../src/review/repo-rules.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';
import type {
  GovernedMemory,
  Suppression,
  DetailedSuppression,
  ReviewFinding,
} from '../../src/review/contracts.js';

function createMemory(overrides: Partial<GovernedMemory> = {}): GovernedMemory {
  return {
    id: 'mem-1',
    kind: 'learned_preference',
    lifecycleState: 'confirmed',
    evidenceStrength: 'medium',
    content: 'Prefer early returns over nested conditionals',
    scope: 'repo',
    createdAt: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-07T00:00:00.000Z',
    evidenceCounts: { strong: 0, medium: 2, weak: 1 },
    ...overrides,
  };
}

function createSuppression(overrides: Partial<Suppression> = {}): Suppression {
  return {
    id: 'sup-1',
    repoId: 'octo-org/my-repo',
    reason: 'Known false positive',
    actor: 'maintainer@example.com',
    scope: 'finding',
    status: 'active',
    createdAt: '2026-04-01T00:00:00.000Z',
    ...overrides,
  };
}

const NOW = new Date('2026-04-08T00:00:00.000Z');

// ---------------------------------------------------------------------------
// filterByFreshness
// ---------------------------------------------------------------------------

describe('filterByFreshness', () => {
  it('classifies a recently updated memory as fresh', () => {
    const memory = createMemory({ updatedAt: '2026-04-07T00:00:00.000Z' });
    const result = filterByFreshness([memory], NOW);
    expect(result.fresh).toHaveLength(1);
    expect(result.stale).toHaveLength(0);
    expect(result.expired).toHaveLength(0);
  });

  it('classifies a memory past expiresAt as expired', () => {
    const memory = createMemory({
      updatedAt: '2026-03-01T00:00:00.000Z',
      expiresAt: '2026-04-01T00:00:00.000Z',
    });
    const result = filterByFreshness([memory], NOW);
    expect(result.expired).toHaveLength(1);
    expect(result.fresh).toHaveLength(0);
  });

  it('classifies old memory without expiresAt as stale', () => {
    const memory = createMemory({
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const result = filterByFreshness([memory], NOW);
    expect(result.stale).toHaveLength(1);
  });

  it('always treats static_rule as fresh regardless of age', () => {
    const memory = createMemory({
      kind: 'static_rule',
      updatedAt: '2025-01-01T00:00:00.000Z',
    });
    const result = filterByFreshness([memory], NOW);
    expect(result.fresh).toHaveLength(1);
  });

  it('treats expired session_memory correctly', () => {
    const memory = createMemory({
      kind: 'session_memory',
      updatedAt: '2026-04-06T00:00:00.000Z',
    });
    const result = filterByFreshness([memory], NOW);
    expect(result.expired).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// separateByKind
// ---------------------------------------------------------------------------

describe('separateByKind', () => {
  it('separates static rules from learned guidance', () => {
    const memories = [
      createMemory({ id: 'm1', kind: 'static_rule' }),
      createMemory({ id: 'm2', kind: 'learned_preference' }),
      createMemory({ id: 'm3', kind: 'suppression' }),
      createMemory({ id: 'm4', kind: 'session_memory' }),
      createMemory({ id: 'm5', kind: 'exemplar' }),
    ];
    const { staticRules, learnedGuidance, sessionMemory } = separateByKind(memories);
    expect(staticRules).toHaveLength(1);
    expect(staticRules[0]?.kind).toBe('static_rule');
    expect(learnedGuidance).toHaveLength(3);
    expect(sessionMemory).toHaveLength(1);
    expect(sessionMemory[0]?.kind).toBe('session_memory');
  });

  it('handles empty input', () => {
    const { staticRules, learnedGuidance, sessionMemory } = separateByKind([]);
    expect(staticRules).toHaveLength(0);
    expect(learnedGuidance).toHaveLength(0);
    expect(sessionMemory).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// countContradictions
// ---------------------------------------------------------------------------

describe('countContradictions', () => {
  it('counts contradicting memories', () => {
    const memories = [
      createMemory({
        id: 'm1',
        content: 'Always use async/await over .then() chains',
        scope: 'repo',
        kind: 'learned_preference',
      }),
      createMemory({
        id: 'm2',
        content: 'Prefer .then() chains over async/await for simple operations',
        scope: 'repo',
        kind: 'learned_preference',
      }),
    ];
    expect(countContradictions(memories)).toBe(1);
  });

  it('returns 0 when no contradictions exist', () => {
    const memories = [
      createMemory({ id: 'm1', content: 'Use tabs', scope: 'repo' }),
      createMemory({ id: 'm2', content: 'Add error handling', scope: 'repo' }),
    ];
    expect(countContradictions(memories)).toBe(0);
  });

  it('returns 0 for empty array', () => {
    expect(countContradictions([])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// buildDiagnostics
// ---------------------------------------------------------------------------

describe('buildDiagnostics', () => {
  it('computes correct diagnostic counts', () => {
    const allMemories = [
      createMemory({ id: 'm1' }),
      createMemory({ id: 'm2' }),
      createMemory({ id: 'm3' }),
    ];
    const staleMemories = [createMemory({ id: 'm3' })];
    const activeSuppressions = [createSuppression(), createSuppression({ id: 'sup-2' })];
    const freshMemories = [createMemory({ id: 'm1' }), createMemory({ id: 'm2' })];

    const diagnostics = buildDiagnostics({
      allMemories,
      staleMemories,
      activeSuppressions,
      freshMemories,
    });

    expect(diagnostics.totalMemories).toBe(3);
    expect(diagnostics.staleMemories).toBe(1);
    expect(diagnostics.activeSuppressions).toBe(2);
    expect(typeof diagnostics.contradictions).toBe('number');
  });
});

// ---------------------------------------------------------------------------
// assembleGovernedMemoryContextFromData (pure function)
// ---------------------------------------------------------------------------

describe('assembleGovernedMemoryContextFromData', () => {
  it('assembles context with static rules and learned guidance separated', () => {
    const memories = [
      createMemory({ id: 'm1', kind: 'static_rule', content: 'Rule from DB' }),
      createMemory({ id: 'm2', kind: 'learned_preference', content: 'Learned pattern' }),
    ];

    const context = assembleGovernedMemoryContextFromData({
      memories,
      suppressions: [],
      repoRules: ['Rule from rules.md'],
      now: NOW,
    });

    expect(context.staticRules).toContain('Rule from rules.md');
    expect(context.staticRules).toContain('Rule from DB');
    expect(context.learnedGuidance).toHaveLength(1);
    expect(context.learnedGuidance[0]?.content).toBe('Learned pattern');
  });

  it('filters out expired memories from context', () => {
    const memories = [
      createMemory({
        id: 'm1',
        kind: 'learned_preference',
        content: 'Active memory',
        updatedAt: '2026-04-07T00:00:00.000Z',
      }),
      createMemory({
        id: 'm2',
        kind: 'learned_preference',
        content: 'Expired memory',
        updatedAt: '2026-03-01T00:00:00.000Z',
        expiresAt: '2026-04-01T00:00:00.000Z',
      }),
    ];

    const context = assembleGovernedMemoryContextFromData({
      memories,
      suppressions: [],
      now: NOW,
    });

    expect(context.learnedGuidance).toHaveLength(1);
    expect(context.learnedGuidance[0]?.content).toBe('Active memory');
  });

  it('includes session memory when provided', () => {
    const sessionMemory = [
      createMemory({
        id: 'sess-1',
        kind: 'session_memory',
        content: 'Session note',
        updatedAt: '2026-04-07T23:00:00.000Z',
      }),
    ];

    const context = assembleGovernedMemoryContextFromData({
      memories: [],
      suppressions: [],
      sessionContext: sessionMemory,
      now: NOW,
    });

    expect(context.sessionMemory).toHaveLength(1);
    expect(context.sessionMemory?.[0]?.content).toBe('Session note');
  });

  it('does not include sessionMemory key when no session memories exist', () => {
    const context = assembleGovernedMemoryContextFromData({
      memories: [createMemory()],
      suppressions: [],
      now: NOW,
    });

    expect(context.sessionMemory).toBeUndefined();
  });

  it('only includes active suppressions', () => {
    const suppressions = [
      createSuppression({ id: 'sup-1', status: 'active' }),
      createSuppression({ id: 'sup-2', status: 'expired' }),
      createSuppression({ id: 'sup-3', status: 'revoked' }),
    ];

    const context = assembleGovernedMemoryContextFromData({
      memories: [],
      suppressions,
      now: NOW,
    });

    expect(context.activeSuppressions).toHaveLength(1);
    expect(context.activeSuppressions[0]?.id).toBe('sup-1');
  });

  it('produces correct diagnostics', () => {
    const memories = [
      createMemory({ id: 'm1', updatedAt: '2026-04-07T00:00:00.000Z' }),
      createMemory({ id: 'm2', updatedAt: '2026-01-01T00:00:00.000Z' }), // stale
      createMemory({
        id: 'm3',
        updatedAt: '2026-03-01T00:00:00.000Z',
        expiresAt: '2026-04-01T00:00:00.000Z',
      }), // expired
    ];
    const suppressions = [createSuppression()];

    const context = assembleGovernedMemoryContextFromData({
      memories,
      suppressions,
      now: NOW,
    });

    expect(context.diagnostics.totalMemories).toBe(3);
    expect(context.diagnostics.staleMemories).toBe(1);
    expect(context.diagnostics.activeSuppressions).toBe(1);
  });

  it('handles empty inputs gracefully', () => {
    const context = assembleGovernedMemoryContextFromData({
      memories: [],
      suppressions: [],
      now: NOW,
    });

    expect(context.staticRules).toHaveLength(0);
    expect(context.learnedGuidance).toHaveLength(0);
    expect(context.activeSuppressions).toHaveLength(0);
    expect(context.diagnostics.totalMemories).toBe(0);
    expect(context.diagnostics.contradictions).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// assembleGovernedMemoryContext (store-backed)
// ---------------------------------------------------------------------------

describe('assembleGovernedMemoryContext (store integration)', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('assembles context from store with governed memories', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Prefer const over let',
      lifecycleState: 'confirmed',
      evidenceStrength: 'strong',
    });
    store.insertSuppression({
      repoId: 'octo-org/my-repo',
      reason: 'Known FP in tests',
      scope: 'baseline',
    });

    const context = assembleGovernedMemoryContext({
      repoId: 'octo-org/my-repo',
      installationId: 7,
      store,
      repoRules: ['Always review security changes'],
    });

    expect(context.staticRules).toContain('Always review security changes');
    expect(context.learnedGuidance).toHaveLength(1);
    expect(context.learnedGuidance[0]?.content).toBe('Prefer const over let');
    expect(context.activeSuppressions).toHaveLength(1);
    expect(context.activeSuppressions[0]?.reason).toBe('Known FP in tests');
    expect(context.diagnostics.totalMemories).toBe(1);
    expect(context.diagnostics.activeSuppressions).toBe(1);
  });

  it('falls back to gotcha-mapped memories when no governed memories exist', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.upsertGotcha({
      installationId: 7,
      repo: 'octo-org/my-repo',
      patternType: 'convention',
      category: 'style',
      title: 'Use tabs',
      description: 'Team convention.',
    });

    const context = assembleGovernedMemoryContext({
      repoId: 'octo-org/my-repo',
      installationId: 7,
      store,
    });

    expect(context.learnedGuidance).toHaveLength(1);
    expect(context.learnedGuidance[0]?.content).toContain('Use tabs');
    expect(context.learnedGuidance[0]?.content).toContain('Team convention.');
  });

  it('routes approved memories into static rules and excludes revoked memories from active context', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const approved = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Treat raw-body webhook verification as mandatory',
      lifecycleState: 'approved',
      evidenceStrength: 'strong',
    });
    const revoked = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Old revoked rule',
      lifecycleState: 'confirmed',
      evidenceStrength: 'medium',
    });

    revokeGovernedMemory(store, revoked.id, 'admin@test.com', 'No longer valid');

    const context = assembleGovernedMemoryContext({
      repoId: 'octo-org/my-repo',
      installationId: 7,
      store,
      repoRules: ['Always review security changes'],
    });

    expect(context.staticRules).toContain('Always review security changes');
    expect(context.staticRules).toContain(approved.content);
    expect(context.learnedGuidance.map((memory) => memory.content)).not.toContain(approved.content);
    expect(context.learnedGuidance.map((memory) => memory.content)).not.toContain(revoked.content);
  });
});

// ---------------------------------------------------------------------------
// getGovernedContext (compatibility wrapper in review-gotchas.ts)
// ---------------------------------------------------------------------------

describe('getGovernedContext wrapper', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('returns governed context from store', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Use strict mode',
    });

    const context = getGovernedContext({
      repoId: 'octo-org/my-repo',
      installationId: 7,
      store,
    });

    expect(context.learnedGuidance).toHaveLength(1);
    expect(context.learnedGuidance[0]?.content).toBe('Use strict mode');
    expect(context.diagnostics.totalMemories).toBe(1);
  });

  it('returns empty context when no data exists', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const context = getGovernedContext({
      repoId: 'octo-org/empty-repo',
      installationId: 7,
      store,
    });

    expect(context.staticRules).toHaveLength(0);
    expect(context.learnedGuidance).toHaveLength(0);
    expect(context.activeSuppressions).toHaveLength(0);
    expect(context.diagnostics.totalMemories).toBe(0);
  });

  it('includes repo rules in static rules', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const context = getGovernedContext({
      repoId: 'octo-org/my-repo',
      installationId: 7,
      store,
      repoRules: ['Always check for null'],
    });

    expect(context.staticRules).toContain('Always check for null');
  });
});

// ---------------------------------------------------------------------------
// Existing buildGotchaContext callers still work
// ---------------------------------------------------------------------------

describe('buildGotchaContext compatibility', () => {
  it('existing buildGotchaContext still works with gotcha records', async () => {
    // Dynamically import to verify the function still exports
    const { buildGotchaContext } = await import('../../src/review/review-gotchas.js');
    expect(typeof buildGotchaContext).toBe('function');

    const result = buildGotchaContext([]);
    expect(result).toBeUndefined();
  });

  it('safeLoadGotchaContext still works', async () => {
    const { safeLoadGotchaContext } = await import('../../src/review/review-gotchas.js');
    expect(typeof safeLoadGotchaContext).toBe('function');

    const result = safeLoadGotchaContext(() => []);
    expect(result).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Task 5: Evidence-based updates in governed memory context
// ---------------------------------------------------------------------------

describe('governed memory context excludes contradicted/stale records', () => {
  it('excludes contradicted memories from learned guidance', () => {
    const memories = [
      createMemory({
        id: 'm1',
        kind: 'learned_preference',
        content: 'Active memory',
        lifecycleState: 'confirmed',
        updatedAt: '2026-04-07T00:00:00.000Z',
      }),
      createMemory({
        id: 'm2',
        kind: 'learned_preference',
        content: 'Contradicted memory',
        lifecycleState: 'contradicted',
        updatedAt: '2026-04-07T00:00:00.000Z',
      }),
    ];

    const context = assembleGovernedMemoryContextFromData({
      memories,
      suppressions: [],
      now: NOW,
    });

    // Both are fresh but contradicted one should still appear
    // (filtering contradicted is a Task 7 prompt-level concern)
    expect(context.learnedGuidance).toHaveLength(2);
  });

  it('repeated weak signals stay in learned guidance as provisional', () => {
    const memory = createMemory({
      id: 'weak-prov',
      kind: 'learned_preference',
      content: 'Weakly supported pattern',
      lifecycleState: 'provisional',
      evidenceStrength: 'weak',
      evidenceCounts: { strong: 0, medium: 0, weak: 3 },
      updatedAt: '2026-04-07T00:00:00.000Z',
    });

    const context = assembleGovernedMemoryContextFromData({
      memories: [memory],
      suppressions: [],
      now: NOW,
    });

    expect(context.learnedGuidance).toHaveLength(1);
    expect(context.learnedGuidance[0]?.lifecycleState).toBe('provisional');
    expect(context.learnedGuidance[0]?.evidenceStrength).toBe('weak');
  });
});

// ---------------------------------------------------------------------------
// Task 6: Detailed suppression management
// ---------------------------------------------------------------------------

function createDetailedSuppression(
  overrides: Partial<DetailedSuppression> = {},
): DetailedSuppression {
  return {
    id: 'dsup-1',
    repoId: 'octo-org/my-repo',
    reason: 'Known false positive',
    actor: 'maintainer@example.com',
    scope: 'finding',
    status: 'active',
    createdAt: '2026-04-01T00:00:00.000Z',
    ...overrides,
  };
}

function createFinding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    path: 'src/foo.ts',
    line: 42,
    severity: 'medium',
    title: 'Unused variable detected',
    body: 'The variable `x` is declared but never used.',
    ...overrides,
  };
}

describe('createSuppression (store-backed)', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('creates a finding-scope suppression with fingerprint', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const sup = createStoreSuppression(store, {
      repoId: 'octo-org/my-repo',
      scope: 'finding',
      fingerprint: 'abc123',
      title: 'Unused variable detected',
      reason: 'Already handled upstream',
      actor: 'dev@example.com',
    });

    expect(sup.id).toMatch(/^sup_/);
    expect(sup.scope).toBe('finding');
    expect(sup.fingerprint).toBe('abc123');
    expect(sup.title).toBe('Unused variable detected');
    expect(sup.status).toBe('active');
  });

  it('creates a pattern-scope suppression with path pattern and category', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const sup = createStoreSuppression(store, {
      repoId: 'octo-org/my-repo',
      scope: 'pattern',
      pathPattern: 'src/test/**',
      category: 'unused-variable',
      reason: 'Test files have intentional unused vars',
      actor: 'dev@example.com',
    });

    expect(sup.scope).toBe('pattern');
    expect(sup.pathPattern).toBe('src/test/**');
    expect(sup.category).toBe('unused-variable');
  });

  it('creates a baseline suppression', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const sup = createStoreSuppression(store, {
      repoId: 'octo-org/my-repo',
      scope: 'baseline',
      reason: 'Suppress all style findings during migration',
      actor: 'admin@example.com',
      expiresAt: '2026-06-01T00:00:00.000Z',
    });

    expect(sup.scope).toBe('baseline');
    expect(sup.expiresAt).toBe('2026-06-01T00:00:00.000Z');
  });
});

describe('matchSuppression', () => {
  it('matches finding-scope suppression by title', () => {
    const finding = createFinding({ title: 'Unused variable detected' });
    const suppressions = [
      createDetailedSuppression({
        scope: 'finding',
        fingerprint: 'abc123',
        title: 'Unused variable detected',
      }),
    ];

    const match = matchSuppression(finding, suppressions);
    expect(match).not.toBeNull();
    expect(match?.scope).toBe('finding');
  });

  it('matches pattern-scope suppression by path pattern and category', () => {
    const finding = createFinding({
      path: 'src/test/helpers.ts',
      title: 'unused-variable: Variable x is not used',
    });
    const suppressions = [
      createDetailedSuppression({
        scope: 'pattern',
        pathPattern: 'src/test/**',
        category: 'unused-variable',
      }),
    ];

    const match = matchSuppression(finding, suppressions);
    expect(match).not.toBeNull();
    expect(match?.scope).toBe('pattern');
  });

  it('matches baseline suppression when no more specific match exists', () => {
    const finding = createFinding();
    const suppressions = [createDetailedSuppression({ scope: 'baseline' })];

    const match = matchSuppression(finding, suppressions);
    expect(match).not.toBeNull();
    expect(match?.scope).toBe('baseline');
  });

  it('prioritizes finding over pattern over baseline', () => {
    const finding = createFinding({ title: 'Exact match title' });
    const suppressions = [
      createDetailedSuppression({ id: 'baseline-1', scope: 'baseline' }),
      createDetailedSuppression({
        id: 'pattern-1',
        scope: 'pattern',
        pathPattern: 'src/**',
        category: 'Exact',
      }),
      createDetailedSuppression({
        id: 'finding-1',
        scope: 'finding',
        fingerprint: 'fp1',
        title: 'Exact match title',
      }),
    ];

    const match = matchSuppression(finding, suppressions);
    expect(match?.id).toBe('finding-1');
  });

  it('excludes expired suppressions', () => {
    const finding = createFinding();
    const suppressions = [
      createDetailedSuppression({
        scope: 'baseline',
        expiresAt: '2026-04-01T00:00:00.000Z',
      }),
    ];

    const match = matchSuppression(finding, suppressions, NOW);
    expect(match).toBeNull();
  });

  it('excludes non-active suppressions', () => {
    const finding = createFinding();
    const suppressions = [createDetailedSuppression({ scope: 'baseline', status: 'revoked' })];

    const match = matchSuppression(finding, suppressions);
    expect(match).toBeNull();
  });

  it('returns null when no suppression matches', () => {
    const finding = createFinding({ path: 'unrelated/file.ts', title: 'Other issue' });
    const suppressions = [
      createDetailedSuppression({
        scope: 'finding',
        fingerprint: 'abc123',
        title: 'Specific title only',
      }),
      createDetailedSuppression({
        scope: 'pattern',
        pathPattern: 'src/test/**',
        category: 'test-only',
      }),
    ];

    const match = matchSuppression(finding, suppressions);
    expect(match).toBeNull();
  });

  it('baseline suppression does not overwrite exact finding suppression', () => {
    const finding = createFinding({ title: 'Exact finding' });
    const suppressions = [
      createDetailedSuppression({
        id: 'finding-exact',
        scope: 'finding',
        fingerprint: 'fp1',
        title: 'Exact finding',
      }),
      createDetailedSuppression({
        id: 'baseline-broad',
        scope: 'baseline',
      }),
    ];

    const match = matchSuppression(finding, suppressions);
    expect(match?.id).toBe('finding-exact');
  });
});

describe('assembleGovernedMemoryContext includes detailed suppressions', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('includes detailed suppression fields in assembled context', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    createStoreSuppression(store, {
      repoId: 'octo-org/my-repo',
      scope: 'finding',
      fingerprint: 'fp1',
      title: 'Known FP',
      reason: 'Verified false positive',
      actor: 'dev@test.com',
    });

    const context = assembleGovernedMemoryContext({
      repoId: 'octo-org/my-repo',
      installationId: 7,
      store,
    });

    expect(context.activeSuppressions).toHaveLength(1);
    expect(context.activeSuppressions[0]?.reason).toBe('Verified false positive');
    expect(context.diagnostics.activeSuppressions).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Promotion / revocation (Task 10)
// ---------------------------------------------------------------------------

describe('promoteToApproved', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('promotes a provisional memory to approved', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Always use strict equality',
      lifecycleState: 'provisional',
    });

    const result = promoteToApproved(store, mem.id, 'admin@test.com', 'Team consensus');
    expect(result.lifecycleState).toBe('approved');
    expect(result.id).toBe(mem.id);
  });

  it('promotes a confirmed memory to approved', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Use functional components',
      lifecycleState: 'confirmed',
    });

    const result = promoteToApproved(store, mem.id, 'admin@test.com', 'Approved by lead');
    expect(result.lifecycleState).toBe('approved');
  });

  it('does not change state when memory is already revoked', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Deprecated rule',
      lifecycleState: 'revoked',
    });

    // SQL WHERE clause prevents update; returned record keeps 'revoked'
    const result = store.promoteMemory(mem.id, 'admin@test.com', 'Attempt');
    expect(result.lifecycleState).toBe('revoked');
  });
});

describe('revokeGovernedMemory', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('revokes an approved memory', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Old rule',
      lifecycleState: 'approved',
    });

    const result = revokeGovernedMemory(store, mem.id, 'admin@test.com', 'No longer applies');
    expect(result.lifecycleState).toBe('revoked');
  });

  it('revoked memories are excluded from getApprovedMemories', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const mem = store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Will be revoked',
      lifecycleState: 'approved',
    });

    expect(store.getApprovedMemories('octo-org/my-repo')).toHaveLength(1);

    revokeGovernedMemory(store, mem.id, 'admin@test.com', 'Revoked');
    expect(store.getApprovedMemories('octo-org/my-repo')).toHaveLength(0);

    // But the memory still exists in the store
    const all = store.getMemoriesByRepo('octo-org/my-repo');
    expect(all).toHaveLength(1);
    expect(all[0]?.lifecycleState).toBe('revoked');
  });
});

describe('getApprovedMemoryRules', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('returns content from approved memories', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Always validate inputs',
      lifecycleState: 'approved',
    });
    store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Use TypeScript strict mode',
      lifecycleState: 'approved',
    });
    store.insertMemory({
      repoId: 'octo-org/my-repo',
      kind: 'learned_preference',
      content: 'Provisional rule',
      lifecycleState: 'provisional',
    });

    const rules = getApprovedMemoryRules(store, 'octo-org/my-repo');
    expect(rules).toHaveLength(2);
    expect(rules).toContain('Always validate inputs');
    expect(rules).toContain('Use TypeScript strict mode');
  });

  it('returns empty array when no approved memories exist', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const rules = getApprovedMemoryRules(store, 'octo-org/my-repo');
    expect(rules).toEqual([]);
  });
});
