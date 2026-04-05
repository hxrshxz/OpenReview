import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildLocalReviewRequest } from '../../src/cli/local-review-request.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';

describe('local review request contracts', () => {
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('builds a canonical ReviewRequest for staged changes with repo policy and memory context attached', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'staged' },
        cwd: repo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        reviewPolicy: expect.objectContaining({
          instructions: 'Focus on auth and webhook edge cases.',
        }),
        memoryContext: expect.objectContaining({
          summary: expect.stringContaining('README.md'),
          sources: expect.arrayContaining([
            expect.objectContaining({ path: 'README.md' }),
            expect.objectContaining({ path: 'package.json' }),
          ]),
          selectedSources: expect.arrayContaining([
            expect.objectContaining({ path: 'docs/architecture.md' }),
          ]),
          diagnostics: expect.objectContaining({
            selectionStatus: 'hit',
          }),
        }),
        diff: expect.stringContaining('verifySignature'),
        files: [
          expect.objectContaining({
            path: 'src/github/webhook-handler.ts',
          }),
        ],
      }),
    );
  });

  it('applies repo include and exclude rules to both files and diff for local staged reviews', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    expect(request.files?.map((file) => file.path)).toEqual(['src/github/webhook-handler.ts']);
    expect(request.diff).toContain('src/github/webhook-handler.ts');
    expect(request.diff).not.toContain('docs/readme.md');
  });

  it('builds an intentional empty local review request when scoped changes are fully excluded', async () => {
    const repo = await createGitFixtureRepo('excluded-only-staged');
    fixtures.push(repo);

    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    expect(request.files).toEqual([]);
    expect(request.diff).toContain('No reviewable changes remain after applying local path filters.');
    expect(request.reviewPolicy).toEqual(expect.objectContaining({
      paths: expect.objectContaining({
        include: ['src/github/**'],
        exclude: ['docs/**'],
      }),
    }));
  });

  it('supports worktree, committed, and all diff modes through the same request shape', async () => {
    const worktreeRepo = await createGitFixtureRepo('worktree');
    const branchRepo = await createGitFixtureRepo('branch');
    fixtures.push(worktreeRepo, branchRepo);

    await writeFile(join(branchRepo.cwd, 'src/github/webhook-handler.ts'), [
      'export function verifySignature(signature: string, rawBody: string) {',
      '  const accepted = signature === rawBody;',
      '  const auditLabel = `${signature}:${rawBody}`;',
      '  return accepted && auditLabel.length > 0;',
      '}',
      '',
    ].join('\n'));

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'worktree' },
        cwd: worktreeRepo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('verifySignature'),
        memoryContext: expect.objectContaining({
          sources: expect.arrayContaining([
            expect.objectContaining({ path: 'README.md' }),
          ]),
          diagnostics: expect.objectContaining({
            selectionStatus: expect.stringMatching(/hit|miss/),
          }),
        }),
      }),
    );

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'committed', baseRef: 'main' },
        cwd: branchRepo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('verifySignature'),
        memoryContext: expect.objectContaining({
          sources: expect.arrayContaining([
            expect.objectContaining({ path: 'README.md' }),
          ]),
          diagnostics: expect.objectContaining({
            selectionStatus: expect.stringMatching(/hit|miss/),
          }),
        }),
      }),
    );

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'all', baseRef: 'main' },
        cwd: branchRepo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('auditLabel'),
        memoryContext: expect.objectContaining({
          sources: expect.arrayContaining([
            expect.objectContaining({ path: 'README.md' }),
          ]),
          diagnostics: expect.objectContaining({
            selectionStatus: expect.stringMatching(/hit|miss/),
          }),
        }),
      }),
    );
  });
});
