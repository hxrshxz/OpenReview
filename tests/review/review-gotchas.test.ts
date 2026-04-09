import { describe, expect, it, vi } from 'vitest';

import { buildGotchaContext } from '../../src/review/review-gotchas.js';
import type { RepoGotchaRecord } from '../../src/storage/store.js';

const NOW = new Date('2026-04-08T00:00:00.000Z');
const buildGotchaContextWithSignals = buildGotchaContext as unknown as (
  gotchas: readonly RepoGotchaRecord[],
  input?: {
    files?: readonly { path: string }[];
    diff?: string;
  },
) => ReturnType<typeof buildGotchaContext>;

function createGotcha(overrides: Partial<RepoGotchaRecord>): RepoGotchaRecord {
  return {
    id: 1,
    installationId: 1,
    repo: 'openreview-fixture',
    patternType: 'false_positive',
    category: 'correctness',
    title: 'Generic confidence-only gotcha',
    description: 'Generic repository guidance with no path-specific relevance.',
    evidenceCount: 3,
    firstSeen: '2026-03-01T00:00:00.000Z',
    lastSeen: '2026-04-01T00:00:00.000Z',
    expiresAt: '2026-06-01T00:00:00.000Z',
    confidence: 0.8,
    reinforcementCount: 1,
    ...overrides,
  };
}

describe('review gotcha retrieval', () => {
  it('ranks path-relevant gotchas ahead of more confident generic entries when relevance signals exist', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Generic confidence-only gotcha',
          description: 'General webhook signature verification caution for repository changes.',
          confidence: 0.95,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
        createGotcha({
          id: 2,
          patternType: 'accepted_risk',
          category: 'security',
          title: 'Webhook signature verification needs raw body handling',
          description:
            'Changes touching webhook signature verification and raw body parsing often need extra care.',
          filePattern: 'src/github/**',
          confidence: 0.34,
          lastReinforcedAt: '2026-04-06T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/github/webhook-handler.ts' }],
        diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      },
    );

    expect(context?.entries.map((entry) => entry.title)).toEqual([
      'Webhook signature verification needs raw body handling',
      'Generic confidence-only gotcha',
    ]);

    vi.useRealTimers();
  });

  it('drops unrelated gotchas when relevance signals are present but falls back to confidence-only behavior otherwise', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const gotchas = [
      createGotcha({
        id: 1,
        title: 'Architecture doc reminders',
        description: 'Repository-wide documentation reminder.',
        confidence: 0.85,
        lastReinforcedAt: '2026-04-07T00:00:00.000Z',
      }),
      createGotcha({
        id: 2,
        title: 'SQL migrations need transaction safety',
        description:
          'Database migration diffs should preserve transaction safety and rollback semantics.',
        filePattern: 'src/storage/**',
        confidence: 0.7,
        lastReinforcedAt: '2026-04-05T00:00:00.000Z',
      }),
    ];

    expect(
      buildGotchaContextWithSignals(gotchas, {
        files: [{ path: 'src/github/webhook-handler.ts' }],
        diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      }),
    ).toBeUndefined();

    expect(buildGotchaContext(gotchas)).toEqual({
      entries: [
        expect.objectContaining({ title: 'Architecture doc reminders' }),
        expect.objectContaining({ title: 'SQL migrations need transaction safety' }),
      ],
    });

    vi.useRealTimers();
  });

  it('keeps the final ranked list capped and stable', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const gotchas = [
      createGotcha({
        id: 1,
        title: 'Webhook raw body verification',
        description: 'Webhook signature verification should use the exact raw body.',
        filePattern: 'src/github/**',
        confidence: 0.55,
        lastReinforcedAt: '2026-04-07T00:00:00.000Z',
      }),
      createGotcha({
        id: 2,
        title: 'Webhook replay protection',
        description: 'Webhook changes should preserve timestamp and replay validation.',
        filePattern: 'src/github/**',
        confidence: 0.54,
        lastReinforcedAt: '2026-04-06T00:00:00.000Z',
      }),
      createGotcha({
        id: 3,
        title: 'Webhook handler path scoping',
        description: 'Webhook routing changes often need path-specific validation.',
        filePattern: 'src/github/**',
        confidence: 0.53,
        lastReinforcedAt: '2026-04-05T00:00:00.000Z',
      }),
      createGotcha({
        id: 4,
        title: 'Webhook secret rotation',
        description: 'Webhook secret rotation should not break signature validation.',
        filePattern: 'src/github/**',
        confidence: 0.52,
        lastReinforcedAt: '2026-04-04T00:00:00.000Z',
      }),
    ];

    const context = buildGotchaContextWithSignals(gotchas, {
      files: [{ path: 'src/github/webhook-handler.ts' }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
    });
    const repeated = buildGotchaContextWithSignals(gotchas, {
      files: [{ path: 'src/github/webhook-handler.ts' }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
    });

    expect(context?.entries).toHaveLength(3);
    expect(context?.entries[0]?.title).toBe('Webhook raw body verification');
    expect(context?.entries.map((entry) => entry.title)).toEqual(
      repeated?.entries.map((entry) => entry.title),
    );

    vi.useRealTimers();
  });

  it('matches multi-segment file patterns with double-star glob semantics', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Nested migration transaction safety',
          description: 'Nested migration files should preserve transaction safety.',
          filePattern: 'src/**/migrations/*.ts',
          confidence: 0.45,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
        createGotcha({
          id: 2,
          title: 'Generic migration gotcha',
          description: 'General migration guidance.',
          confidence: 0.9,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/storage/db/migrations/001_add_users.ts' }],
        diff: '@@ -1,2 +1,4 @@\n+ export const up = async () => beginTransaction()\n',
      },
    );

    expect(context?.entries).toEqual([
      expect.objectContaining({ title: 'Nested migration transaction safety' }),
    ]);

    vi.useRealTimers();
  });

  it('matches zero-or-more path segments for double-star slash patterns', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Root migration transaction safety',
          description: 'Migration files should preserve transaction safety.',
          filePattern: 'src/**/migrations/*.ts',
          confidence: 0.45,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/migrations/001_add_users.ts' }],
        diff: '@@ -1,2 +1,4 @@\n+ export const up = async () => beginTransaction()\n',
      },
    );

    expect(context?.entries).toEqual([
      expect.objectContaining({ title: 'Root migration transaction safety' }),
    ]);

    vi.useRealTimers();
  });

  it('uses exact nested double-star matches instead of broad prefix fallback scoring', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Nested migration transaction safety',
          description: 'Nested migration files should preserve migration transaction safety.',
          filePattern: 'src/**/migrations/*.ts',
          confidence: 0.31,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
        createGotcha({
          id: 2,
          title: 'Generic migration caution',
          description:
            'Migration transaction caution for repository changes and begintransaction updates.',
          confidence: 0.95,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/storage/db/migrations/001_add_users.ts' }],
        diff: '@@ -1,2 +1,4 @@\n+ export const up = async () => beginTransaction()\n',
      },
    );

    expect(context?.entries.map((entry) => entry.title)).toEqual([
      'Nested migration transaction safety',
      'Generic migration caution',
    ]);

    vi.useRealTimers();
  });

  it('does not treat unrelated nested-glob gotchas as path-relevant from a shared top-level prefix', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Nested migration transaction safety',
          description: 'Database migration rollback safety for nested migration directories.',
          filePattern: 'src/**/migrations/*.ts',
          confidence: 0.31,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/github/webhook-handler.ts' }],
        diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      },
    );

    expect(context).toBeUndefined();

    vi.useRealTimers();
  });

  it('still ranks by path relevance when changed files exist but diff tokenization is empty', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Webhook raw body handling',
          description: 'x',
          filePattern: 'src/github/**',
          confidence: 0.31,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
        createGotcha({
          id: 2,
          title: 'Generic confidence-only gotcha',
          description: 'yyy',
          confidence: 0.95,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/github/webhook-handler.ts' }],
        diff: '++ -- @@',
      },
    );

    expect(context?.entries).toEqual([
      expect.objectContaining({ title: 'Webhook raw body handling' }),
    ]);

    vi.useRealTimers();
  });

  it('keeps non-glob prefix matching path-boundary aware', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Exact github directory gotcha',
          description: 'Webhook directory handling.',
          filePattern: 'src/github',
          confidence: 0.31,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/github-other/webhook-handler.ts' }],
        diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      },
    );

    expect(context).toBeUndefined();

    vi.useRealTimers();
  });

  it('caps and stabilizes the confidence-only fallback when relevance signals are absent', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const gotchas = [
      createGotcha({
        id: 1,
        title: 'Highest confidence fallback',
        confidence: 0.91,
        lastReinforcedAt: '2026-04-07T00:00:00.000Z',
      }),
      createGotcha({
        id: 2,
        title: 'Second confidence fallback',
        confidence: 0.83,
        lastReinforcedAt: '2026-04-06T00:00:00.000Z',
      }),
      createGotcha({
        id: 3,
        title: 'Third confidence fallback',
        confidence: 0.74,
        lastReinforcedAt: '2026-04-05T00:00:00.000Z',
      }),
      createGotcha({
        id: 4,
        title: 'Trimmed fallback entry',
        confidence: 0.65,
        lastReinforcedAt: '2026-04-04T00:00:00.000Z',
      }),
    ];

    const context = buildGotchaContext(gotchas);
    const repeated = buildGotchaContext(gotchas);

    expect(context?.entries.map((entry) => entry.title)).toEqual([
      'Highest confidence fallback',
      'Second confidence fallback',
      'Third confidence fallback',
    ]);
    expect(context?.entries.map((entry) => entry.title)).toEqual(
      repeated?.entries.map((entry) => entry.title),
    );

    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// Task 11: Gotcha retrieval edge cases and degradation
// ---------------------------------------------------------------------------

describe('gotcha retrieval degradation and edge cases', () => {
  it('returns undefined without crashing when all gotchas have expired confidence', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2028-01-01T00:00:00.000Z'));

    const context = buildGotchaContext([
      createGotcha({
        id: 1,
        title: 'Very old gotcha',
        confidence: 0.3,
        lastReinforcedAt: '2025-01-01T00:00:00.000Z',
      }),
    ]);

    // Confidence should have decayed below MIN_CONFIDENCE
    expect(context).toBeUndefined();

    vi.useRealTimers();
  });

  it('handles empty gotcha array gracefully', () => {
    const context = buildGotchaContext([]);
    expect(context).toBeUndefined();
  });

  it('handles gotchas with no filePattern and no relevance signals without crashing', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Generic unmatched gotcha',
          description: 'Completely unrelated topic about database sharding.',
          confidence: 0.6,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      {
        files: [{ path: 'src/cli/output.ts' }],
        diff: '@@ -1,2 +1,4 @@\n+ console.log("hello")\n',
      },
    );

    // Unrelated gotchas should be filtered out by relevance scoring
    expect(context).toBeUndefined();

    vi.useRealTimers();
  });

  it('handles gotchas with undefined lastReinforcedAt gracefully', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContext([
      createGotcha({
        id: 1,
        title: 'No reinforcement date',
        confidence: 0.8,
      }),
    ]);

    // Should fall back to raw confidence without decay
    expect(context).toBeDefined();
    expect(context?.entries).toHaveLength(1);
    expect(context?.entries[0]?.title).toBe('No reinforcement date');

    vi.useRealTimers();
  });

  it('does not crash when relevance input has empty files and empty diff', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    const context = buildGotchaContextWithSignals(
      [
        createGotcha({
          id: 1,
          title: 'Some gotcha',
          confidence: 0.9,
          lastReinforcedAt: '2026-04-07T00:00:00.000Z',
        }),
      ],
      { files: [], diff: '' },
    );

    // With empty input, falls back to confidence-only behavior
    expect(context).toBeDefined();
    expect(context?.entries).toHaveLength(1);

    vi.useRealTimers();
  });
});
