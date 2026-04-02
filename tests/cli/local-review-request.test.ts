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

  it('builds a canonical ReviewRequest for staged changes with repo policy attached', async () => {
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
        diff: expect.stringContaining('verifySignature'),
        files: [
          expect.objectContaining({
            path: 'src/github/webhook-handler.ts',
          }),
        ],
      }),
    );
  });

  it('supports worktree and branch diff modes through the same request shape', async () => {
    const worktreeRepo = await createGitFixtureRepo('worktree');
    const branchRepo = await createGitFixtureRepo('branch');
    fixtures.push(worktreeRepo, branchRepo);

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
      }),
    );

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'branch', baseRef: 'main' },
        cwd: branchRepo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('verifySignature'),
      }),
    );
  });
});
