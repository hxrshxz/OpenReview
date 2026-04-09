import { describe, expect, it } from 'vitest';

import type { RepoIndexNode } from '../../src/review/contracts.js';
import { rankCodebaseContextNodes } from '../../src/shared/file-ordering.js';

interface IndexedNode extends RepoIndexNode {
  readonly imports?: readonly string[];
}

function file(path: string, imports?: readonly string[]): IndexedNode {
  return imports ? { path, type: 'file', imports } : { path, type: 'file' };
}

describe('file ordering', () => {
  it('ranks import neighbors above arbitrary siblings', () => {
    const ordered = rankCodebaseContextNodes({
      candidates: [
        file('src/first.ts'),
        file('src/neighbor.ts'),
        file('src/app.ts', ['src/neighbor.ts']),
      ],
      changedPaths: ['src/app.ts'],
    });

    expect(ordered.map((node) => node.path)).toEqual([
      'src/app.ts',
      'src/neighbor.ts',
      'src/first.ts',
    ]);
  });

  it('uses co-change history to lift files that repeatedly change with the current path set', () => {
    const ordered = rankCodebaseContextNodes({
      candidates: [file('src/app.ts'), file('src/cache.ts'), file('src/db.ts')],
      changedPaths: ['src/app.ts'],
      coChangeScores: {
        'src/cache.ts': 1,
        'src/db.ts': 4,
      },
    });

    expect(ordered.map((node) => node.path)).toEqual(['src/app.ts', 'src/db.ts', 'src/cache.ts']);
  });

  it('uses traversal order only as a tie-breaker when stronger signals exist', () => {
    const ordered = rankCodebaseContextNodes({
      candidates: [
        file('src/a-first.ts'),
        file('src/z-last.ts'),
        file('src/app.ts', ['src/z-last.ts']),
      ],
      changedPaths: ['src/app.ts'],
    });

    expect(ordered.map((node) => node.path)).toEqual([
      'src/app.ts',
      'src/z-last.ts',
      'src/a-first.ts',
    ]);
  });

  it('keeps direct matches above weak indirect neighbors', () => {
    const ordered = rankCodebaseContextNodes({
      candidates: [file('src/helper.ts'), file('src/feature.ts')],
      changedPaths: ['src/feature.ts'],
      coChangeScores: {
        'src/helper.ts': 1,
      },
    });

    expect(ordered.map((node) => node.path)).toEqual(['src/feature.ts', 'src/helper.ts']);
  });

  it('ranks a cross-directory import neighbor ahead of unrelated candidates when included', () => {
    const ordered = rankCodebaseContextNodes({
      candidates: [
        file('src/local-helper.ts'),
        file('shared/db.ts'),
        file('src/app.ts', ['shared/db.ts']),
      ],
      changedPaths: ['src/app.ts'],
    });

    expect(ordered.map((node) => node.path)).toEqual([
      'src/app.ts',
      'shared/db.ts',
      'src/local-helper.ts',
    ]);
  });

  it('ranks reverse import neighbors above weak indirect candidates when included', () => {
    const ordered = rankCodebaseContextNodes({
      candidates: [
        file('src/local-helper.ts'),
        file('src/consumer.ts', ['src/app.ts']),
        file('src/app.ts'),
      ],
      changedPaths: ['src/app.ts'],
    });

    expect(ordered.map((node) => node.path)).toEqual([
      'src/app.ts',
      'src/consumer.ts',
      'src/local-helper.ts',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Task 11: File ordering degradation regression tests
// ---------------------------------------------------------------------------

describe('file ordering degradation', () => {
  it('uses default heuristics when no co-change history is provided', () => {
    const candidates: RepoIndexNode[] = [
      { path: 'src/utils/helper.ts', type: 'file', summary: 'Utility' },
      {
        path: 'src/auth/login.ts',
        type: 'file',
        summary: 'Auth login',
        imports: ['src/utils/helper.ts'],
      },
      { path: 'README.md', type: 'file', summary: 'Docs' },
    ];

    // No coChangeScores provided
    const ordered = rankCodebaseContextNodes({
      candidates,
      changedPaths: ['src/auth/login.ts'],
    });

    // Direct match should still rank first even without co-change data
    expect(ordered[0]?.path).toBe('src/auth/login.ts');
    // Import neighbor should rank above unrelated
    const helperIndex = ordered.findIndex((n) => n.path === 'src/utils/helper.ts');
    const readmeIndex = ordered.findIndex((n) => n.path === 'README.md');
    expect(helperIndex).toBeLessThan(readmeIndex);
  });

  it('returns all candidates in some deterministic order when no changed paths match', () => {
    const candidates: RepoIndexNode[] = [
      { path: 'src/a.ts', type: 'file' },
      { path: 'src/b.ts', type: 'file' },
      { path: 'src/c.ts', type: 'file' },
    ];

    const ordered = rankCodebaseContextNodes({
      candidates,
      changedPaths: ['src/unrelated.ts'],
    });

    // All candidates should still be returned (not filtered out)
    expect(ordered).toHaveLength(3);
    // Repeated calls should produce same order
    const ordered2 = rankCodebaseContextNodes({
      candidates,
      changedPaths: ['src/unrelated.ts'],
    });
    expect(ordered.map((n) => n.path)).toEqual(ordered2.map((n) => n.path));
  });

  it('handles empty candidates gracefully', () => {
    const ordered = rankCodebaseContextNodes({
      candidates: [],
      changedPaths: ['src/auth.ts'],
    });
    expect(ordered).toEqual([]);
  });

  it('handles empty changed paths gracefully', () => {
    const candidates: RepoIndexNode[] = [
      { path: 'src/a.ts', type: 'file' },
      { path: 'src/b.ts', type: 'file' },
    ];

    const ordered = rankCodebaseContextNodes({
      candidates,
      changedPaths: [],
    });

    // Should return all candidates without crashing
    expect(ordered).toHaveLength(2);
  });

  it('degrades gracefully when co-change scores are empty', () => {
    const candidates: RepoIndexNode[] = [
      { path: 'src/a.ts', type: 'file' },
      { path: 'src/b.ts', type: 'file' },
    ];

    const ordered = rankCodebaseContextNodes({
      candidates,
      changedPaths: ['src/a.ts'],
      coChangeScores: [],
    });

    expect(ordered[0]?.path).toBe('src/a.ts');
    expect(ordered).toHaveLength(2);
  });
});
