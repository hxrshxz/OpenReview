import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '../../src/cli/program.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';

describe('review CLI command', () => {
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  function createReviewEngine(): ReviewEngine {
    return {
      async review(): Promise<ReviewResult> {
        return {
          outcome: 'success',
          summary: 'Found one high-risk issue in the webhook path.',
          findings: [
            {
              path: 'src/github/webhook-handler.ts',
              line: 2,
              severity: 'high',
              title: 'Signature validation can be bypassed',
              body: 'The raw body must be part of the signature verification input.',
            },
          ],
        };
      },
    };
  }

  it('runs the shared review engine for staged changes', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    await expect(runCli(['review', '--staged', '--cwd', repo.cwd], { reviewEngine: createReviewEngine() })).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
        stderr: '',
      }),
    );
  });

  it('runs the shared review engine for worktree changes', async () => {
    const repo = await createGitFixtureRepo('worktree');
    fixtures.push(repo);

    await expect(runCli(['review', '--worktree', '--cwd', repo.cwd], { reviewEngine: createReviewEngine() })).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
      }),
    );
  });

  it('runs the shared review engine for branch changes', async () => {
    const repo = await createGitFixtureRepo('branch');
    fixtures.push(repo);

    await expect(runCli(['review', '--branch', 'main', '--cwd', repo.cwd], { reviewEngine: createReviewEngine() })).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
      }),
    );
  });

  it('fails when multiple review targets are provided', async () => {
    await expect(runCli(['review', '--staged', '--worktree'], { reviewEngine: createReviewEngine() })).resolves.toEqual(
      expect.objectContaining({
        exitCode: 1,
        stderr: expect.stringContaining('Choose exactly one review target'),
      }),
    );
  });

  it('fails when branch mode is missing a ref', async () => {
    await expect(runCli(['review', '--branch'], { reviewEngine: createReviewEngine() })).resolves.toEqual(
      expect.objectContaining({
        exitCode: 1,
        stderr: expect.stringContaining('option `--branch <ref>` value is missing'),
      }),
    );
  });

  it('shows review command help', async () => {
    await expect(runCli(['review', '--help'])).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('--staged'),
        stderr: '',
      }),
    );
  });
});
