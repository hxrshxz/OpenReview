import { describe, expect, it } from 'vitest';

import { selectReviewMemoryContext } from '../../src/review/review-memory-retrieval.js';
import type { ReviewMemoryContext } from '../../src/review/review-engine.js';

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
