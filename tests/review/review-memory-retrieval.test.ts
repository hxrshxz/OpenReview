import { describe, expect, it, vi } from 'vitest';

import {
  resolveReviewMemorySourceEmbeddings,
  type ReviewMemoryEmbeddingCache,
} from '../../src/review/review-memory-embeddings.js';
import { selectReviewMemoryContext } from '../../src/review/review-memory-retrieval.js';
import type { ReviewMemoryContext } from '../../src/review/review-engine.js';

type HybridMemorySource = ReviewMemoryContext['sources'][number] & {
  embedding?: readonly number[];
  retrievalDebug?: {
    lexicalRank?: number;
    embeddingRank?: number;
    fusedScore?: number;
  };
};

const memoryContext: ReviewMemoryContext = {
  repository: 'openreview-fixture-repo',
  headSha: 'abc123def456',
  generatedAt: '2026-04-03T00:00:00.000Z',
  summary: 'Repo memory synthesized from README.md, docs/architecture.md.',
  sources: [
    {
      path: 'README.md',
      title: 'Project README',
      excerpt: 'General project context about the OpenReview fixture repository.',
    },
    {
      path: 'docs/architecture.md',
      title: 'Architecture notes',
      excerpt: 'Webhook signature validation must always use the raw request body.',
    },
  ],
  diagnostics: {
    candidateCount: 5,
    sourceCount: 2,
  },
};

describe('review memory retrieval contracts', () => {
  it('computes and reloads deterministic embeddings for memory sources', async () => {
    const cacheEntries = new Map<string, { contentHash: string; embedding: readonly number[] }>();
    const cache: ReviewMemoryEmbeddingCache = {
      get({
        repository,
        headSha,
        sourcePath,
      }: {
        repository: string;
        headSha: string;
        sourcePath: string;
      }) {
        return cacheEntries.get(`${repository}:${headSha}:${sourcePath}`);
      },
      set({
        repository,
        headSha,
        sourcePath,
        contentHash,
        embedding,
      }: {
        repository: string;
        headSha: string;
        sourcePath: string;
        contentHash: string;
        embedding: readonly number[];
      }) {
        cacheEntries.set(`${repository}:${headSha}:${sourcePath}`, { contentHash, embedding });
      },
    };
    const scorer = {
      embed: vi.fn(async (text: string) => [text.length, text.split(/\s+/).length]),
      score: vi.fn((left: readonly number[], right: readonly number[]) =>
        left.reduce((sum, value, index) => sum + value * (right[index] ?? 0), 0),
      ),
    };

    const firstPass = await resolveReviewMemorySourceEmbeddings({
      repository: memoryContext.repository,
      headSha: memoryContext.headSha,
      sources: memoryContext.sources,
      scorer,
      cache,
    });

    expect(firstPass).toEqual([
      expect.objectContaining({ path: 'README.md', status: 'computed' }),
      expect.objectContaining({ path: 'docs/architecture.md', status: 'computed' }),
    ]);
    expect(scorer.embed).toHaveBeenCalledTimes(2);

    const secondPass = await resolveReviewMemorySourceEmbeddings({
      repository: memoryContext.repository,
      headSha: memoryContext.headSha,
      sources: memoryContext.sources,
      scorer,
      cache,
    });

    expect(secondPass).toEqual([
      expect.objectContaining({ path: 'README.md', status: 'cached' }),
      expect.objectContaining({ path: 'docs/architecture.md', status: 'cached' }),
    ]);
    expect(scorer.embed).toHaveBeenCalledTimes(2);
  });

  it('recomputes stale cached embeddings without breaking retrieval', async () => {
    const cache: ReviewMemoryEmbeddingCache = {
      get({ sourcePath }: { sourcePath: string }) {
        return {
          contentHash: `${sourcePath}-stale`,
          embedding: [0, 0],
        };
      },
      set: vi.fn(),
    };
    const scorer = {
      embed: vi.fn(async (text: string) => [text.length, text.split(/\s+/).length]),
      score: vi.fn(() => 0),
    };

    const embeddings = await resolveReviewMemorySourceEmbeddings({
      repository: memoryContext.repository,
      headSha: memoryContext.headSha,
      sources: memoryContext.sources,
      scorer,
      cache,
    });

    expect(embeddings).toEqual([
      expect.objectContaining({ path: 'README.md', status: 'computed' }),
      expect.objectContaining({ path: 'docs/architecture.md', status: 'computed' }),
    ]);

    const selected = selectReviewMemoryContext({
      memoryContext,
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
    });

    expect(selected.selectedSources).toEqual([
      expect.objectContaining({ path: 'docs/architecture.md' }),
    ]);
  });

  it('deterministically selects the most relevant bounded source set for the current diff', () => {
    const selected = selectReviewMemoryContext({
      memoryContext,
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
    });

    expect(selected.selectedSources).toEqual([
      expect.objectContaining({ path: 'docs/architecture.md' }),
    ]);
    expect(selected.diagnostics).toEqual(
      expect.objectContaining({
        selectionStatus: 'hit',
        selectedSourceCount: 1,
        selectedPaths: ['docs/architecture.md'],
      }),
    );
  });

  it('keeps the exact lexical ordering when embeddings are absent', () => {
    const hybridContext: ReviewMemoryContext = {
      ...memoryContext,
      sources: [
        {
          path: 'README.md',
          title: 'Project README',
          excerpt: 'General project context about the OpenReview fixture repository.',
        },
        {
          path: 'docs/architecture.md',
          title: 'Architecture notes',
          excerpt: 'Webhook signature validation must always use the raw request body.',
        },
        {
          path: 'docs/testing.md',
          title: 'Testing guide',
          excerpt: 'Use vitest for repository tests and validation commands.',
        },
      ],
    };

    const selected = selectReviewMemoryContext({
      memoryContext: hybridContext,
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
    });

    expect(selected.selectedSources?.map((source) => source.path)).toEqual([
      'docs/architecture.md',
    ]);
    expect(selected.diagnostics).toEqual(
      expect.objectContaining({
        selectionStatus: 'hit',
        reason: 'Selected by BM25 relevance scoring with path proximity boosting.',
      }),
    );
  });

  it('fuses lexical and embedding ranks and exposes deterministic debug metadata', () => {
    const selected = selectReviewMemoryContext({
      memoryContext: {
        ...memoryContext,
        sources: [
          {
            path: 'docs/testing.md',
            title: 'Testing guide',
            excerpt: 'Use vitest for repository tests and validation commands.',
            embedding: [0.98, 0.02],
          },
          {
            path: 'docs/architecture.md',
            title: 'Architecture notes',
            excerpt: 'Webhook signature validation must always use the raw request body.',
            embedding: [0.82, 0.18],
          },
          {
            path: 'README.md',
            title: 'Project README',
            excerpt: 'General project context about the OpenReview fixture repository.',
            embedding: [0.1, 0.9],
          },
        ] as HybridMemorySource[],
      },
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      queryEmbedding: [0.85, 0.15],
    });

    expect(selected.selectedSources?.map((source) => source.path)).toEqual([
      'docs/architecture.md',
      'docs/testing.md',
    ]);
    expect(selected.diagnostics).toEqual(
      expect.objectContaining({
        selectionStatus: 'hit',
        reason: 'Selected by hybrid lexical plus embedding retrieval with deterministic fusion.',
        selectedSourceCount: 2,
        selectedPaths: ['docs/architecture.md', 'docs/testing.md'],
      }),
    );
    expect(selected.selectedSources?.[0]).toEqual(
      expect.objectContaining({
        retrievalDebug: expect.objectContaining({
          lexicalRank: 1,
          embeddingRank: 2,
          fusedScore: expect.any(Number),
        }),
      }),
    );
    expect(selected.selectedSources?.[1]).toEqual(
      expect.objectContaining({
        retrievalDebug: expect.objectContaining({
          embeddingRank: 1,
          fusedScore: expect.any(Number),
        }),
      }),
    );
    expect(
      (selected.selectedSources?.[1] as HybridMemorySource | undefined)?.retrievalDebug
        ?.lexicalRank,
    ).toBeUndefined();
  });

  it('records a deterministic miss when no source matches the current review context', () => {
    const selected = selectReviewMemoryContext({
      memoryContext,
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/cli/output-renderer.ts', additions: 1, deletions: 0 }],
      diff: '@@ -1,2 +1,4 @@\n+ renderOutput(value)\n',
    });

    expect(selected.selectedSources).toEqual([]);
    expect(selected.diagnostics).toEqual(
      expect.objectContaining({
        selectionStatus: 'miss',
        selectedSourceCount: 0,
      }),
    );
  });

  it('marks retrieval as stale when the active head SHA differs from the memory head SHA and returns degraded sources', () => {
    const selected = selectReviewMemoryContext({
      memoryContext,
      activeHeadSha: 'def789ghi000',
      files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
    });

    expect(selected.selectedSources).toEqual([
      expect.objectContaining({ path: 'README.md' }),
      expect.objectContaining({ path: 'docs/architecture.md' }),
    ]);
    expect(selected.diagnostics).toEqual(
      expect.objectContaining({
        selectionStatus: 'stale',
        selectedSourceCount: 2,
        activeHeadSha: 'def789ghi000',
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Task 11: Retrieval degradation regression tests
// ---------------------------------------------------------------------------

describe('retrieval degradation: embeddings unavailable', () => {
  it('falls back to text matching when no sources have embeddings', () => {
    const selected = selectReviewMemoryContext({
      memoryContext: {
        ...memoryContext,
        sources: [
          {
            path: 'docs/architecture.md',
            title: 'Architecture notes',
            excerpt: 'Webhook signature validation must always use the raw request body.',
          },
          {
            path: 'README.md',
            title: 'Project README',
            excerpt: 'General project context about the OpenReview fixture repository.',
          },
        ],
      },
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      // No queryEmbedding provided — embedding path is completely absent
    });

    // Should still select relevant sources via BM25 text matching
    expect(selected.selectedSources).toBeDefined();
    expect(selected.selectedSources!.length).toBeGreaterThan(0);
    expect(selected.selectedSources![0]).toEqual(
      expect.objectContaining({ path: 'docs/architecture.md' }),
    );
    expect(selected.diagnostics?.selectionStatus).toBe('hit');
    expect(selected.diagnostics?.reason).toContain('BM25');
  });

  it('falls back to lexical ranking when queryEmbedding is provided but sources lack embeddings', () => {
    const selected = selectReviewMemoryContext({
      memoryContext,
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
      diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      queryEmbedding: [0.85, 0.15], // embedding provided but sources don't have embeddings
    });

    // Should still return results via lexical fallback, not crash
    expect(selected.selectedSources).toBeDefined();
    expect(selected.selectedSources!.length).toBeGreaterThan(0);
    expect(selected.diagnostics?.selectionStatus).toBe('hit');
  });

  it('returns empty results without crashing when no sources match at all', () => {
    const selected = selectReviewMemoryContext({
      memoryContext: {
        ...memoryContext,
        sources: [
          {
            path: 'docs/unrelated.md',
            title: 'Unrelated document',
            excerpt: 'Database migration strategies for PostgreSQL clusters.',
          },
        ],
      },
      activeHeadSha: 'abc123def456',
      files: [{ path: 'src/cli/output-renderer.ts', additions: 1, deletions: 0 }],
      diff: '@@ -1,2 +1,4 @@\n+ renderOutput(value)\n',
    });

    expect(selected.selectedSources).toEqual([]);
    expect(selected.diagnostics?.selectionStatus).toBe('miss');
  });
});
