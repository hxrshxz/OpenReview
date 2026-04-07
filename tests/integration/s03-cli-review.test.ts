import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

import { afterEach, describe, expect, it } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';
import { runCli } from '../../src/cli/program.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';

const execFileAsync = promisify(execFile);

describe('S03 CLI review parity contracts', () => {
  const fixtures: GitFixtureRepo[] = [];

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

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('runs the shared review engine locally for staged changes and returns structured terminal output', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);
    const reviewEngine = createReviewEngine();

    await expect(
      runOpenReviewCli(['--staged', '--cwd', repo.cwd], { reviewEngine }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
      }),
    );
  });

  it('keeps the legacy compatibility helper defaulting to staged review when no review flags are passed', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);
    const reviewEngine = createReviewEngine();

    await expect(runOpenReviewCli(['--cwd', repo.cwd], { reviewEngine })).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
        stderr: '',
      }),
    );
  });

  it('preserves staged local review parity through the explicit review subcommand', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);
    const reviewEngine = createReviewEngine();

    await expect(
      runCli(['review', '--staged', '--cwd', repo.cwd], { reviewEngine }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
      }),
    );
  });

  it('keeps legacy branch compatibility isolated to the compatibility helper', async () => {
    const repo = await createGitFixtureRepo('branch');
    fixtures.push(repo);

    const result = await runOpenReviewCli(['--branch', 'main', '--cwd', repo.cwd], {
      reviewEngine: createReviewEngine(),
    });

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stderr: '',
      }),
    );
    expect(result.stdout).toContain('OpenReview');
  });

  it('preserves CLI parity for committed json output through the explicit review subcommand', async () => {
    const repo = await createGitFixtureRepo('branch');
    fixtures.push(repo);

    const result = await runCli(
      ['review', '--committed', '--base', 'main', '--format', 'json', '--cwd', repo.cwd],
      {
        reviewEngine: createReviewEngine(),
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stderr: '',
      }),
    );
    expect(JSON.parse(result.stdout)).toEqual(
      expect.objectContaining({
        target: expect.objectContaining({
          mode: 'committed',
          baseRef: 'main',
        }),
        result: expect.objectContaining({
          outcome: 'success',
        }),
      }),
    );
  });

  it('fails with an actionable error when all mode omits base', async () => {
    await expect(
      runCli(['review', '--all'], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 2,
        stderr: expect.stringContaining('--base <ref> is required for --all'),
      }),
    );
  });

  it('reports public review parity coverage from the verify:s03 script', async () => {
    const { stdout } = await execFileAsync('npm', ['run', 'verify:s03'], {
      cwd: process.cwd(),
    });

    expect(stdout).toContain('review command');
    expect(stdout).toContain('staged');
    expect(stdout).toContain('worktree');
    expect(stdout).toContain('committed/json');
    expect(stdout).toContain('all/agent');
    expect(stdout).not.toContain('branch local review modes');
  });
});
