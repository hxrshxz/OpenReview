import { describe, expect, it } from 'vitest';

import { buildReviewMemoryContext } from '../../src/review/review-memory.js';

describe('review memory contracts', () => {
  it('builds a bounded repo-memory artifact from review-relevant documents', () => {
    const memory = buildReviewMemoryContext({
      repository: 'openreview-fixture-repo',
      headSha: 'abc123def456',
      now: () => new Date('2026-04-03T00:00:00.000Z'),
      documents: [
        {
          path: 'README.md',
          content: '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n',
        },
        {
          path: 'package.json',
          content: JSON.stringify({
            name: 'openreview-fixture-repo',
            scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' },
            dependencies: { fastify: '^5.0.0' },
          }),
        },
        {
          path: 'tsconfig.json',
          content: JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } }),
        },
      ],
    });

    expect(memory).toEqual({
      repository: 'openreview-fixture-repo',
      headSha: 'abc123def456',
      generatedAt: '2026-04-03T00:00:00.000Z',
      summary: 'Repo memory synthesized from README.md, package.json, tsconfig.json.',
      sources: [
        expect.objectContaining({ path: 'README.md', title: 'Project README', excerpt: expect.stringContaining('webhook verification') }),
        expect.objectContaining({ path: 'package.json', title: 'Package manifest', excerpt: expect.stringContaining('scripts: build, test') }),
        expect.objectContaining({ path: 'tsconfig.json', title: 'TypeScript config' }),
      ],
      diagnostics: {
        candidateCount: 5,
        sourceCount: 3,
      },
    });
  });

  it('returns undefined when no review-relevant documents are available', () => {
    expect(
      buildReviewMemoryContext({
        repository: 'openreview-fixture-repo',
        headSha: 'abc123def456',
        documents: [],
      }),
    ).toBeUndefined();
  });
});
