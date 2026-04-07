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

    await expect(
      runCli(['review', '--staged', '--cwd', repo.cwd], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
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

    await expect(
      runCli(['review', '--worktree', '--cwd', repo.cwd], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
      }),
    );
  });

  it('returns machine-readable json output for committed review mode without banner text mixed in', async () => {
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
    expect(result.stdout.trimStart().startsWith('{')).toBe(true);
  });

  it('returns deterministic agent output for all review mode', async () => {
    const repo = await createGitFixtureRepo('branch');
    fixtures.push(repo);

    const result = await runCli(
      ['review', '--all', '--base', 'main', '--format', 'agent', '--cwd', repo.cwd],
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
    expect(result.stdout).toContain('OpenReview Agent Report');
    expect(result.stdout).toContain('Target: all (base=main)');
    expect(result.stdout).toContain('Outcome: success');
    expect(result.stdout).toContain('Summary:');
    expect(result.stdout).toContain('Findings:');
  });

  it('fails when multiple review targets are provided', async () => {
    await expect(
      runCli(['review', '--staged', '--worktree'], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 2,
        stderr: expect.stringContaining('Choose exactly one review scope'),
      }),
    );
  });

  it('rejects legacy branch mode on the public review command', async () => {
    await expect(
      runCli(['review', '--branch', 'main'], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 1,
        stderr: expect.stringContaining('Unknown option `--branch`'),
      }),
    );
  });

  it('fails when base is provided without committed or all', async () => {
    const result = await runCli(['review', '--base', 'main'], {
      reviewEngine: createReviewEngine(),
    });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('Choose exactly one review scope');
    expect(result.stderr).toContain('Use --committed --base <ref> or --all --base <ref>.');
    expect(result.stdout).toContain('openrev review --committed --base main');
    expect(result.stdout).toContain('openrev review --all --base origin/main --format json');
  });

  it('fails when staged mode is combined with base', async () => {
    await expect(
      runCli(['review', '--staged', '--base', 'main'], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 2,
        stderr: expect.stringContaining('--base <ref> requires --committed or --all'),
      }),
    );
  });

  it('fails when worktree mode is combined with base', async () => {
    await expect(
      runCli(['review', '--worktree', '--base', 'main'], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 2,
        stderr: expect.stringContaining('--base <ref> requires --committed or --all'),
      }),
    );
  });

  it('fails when staged mode is combined with base', async () => {
    await expect(
      runCli(['review', '--staged', '--base', 'main'], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 2,
        stderr: expect.stringContaining('--base <ref> requires --committed or --all'),
      }),
    );
  });

  it('fails when worktree mode is combined with base', async () => {
    await expect(
      runCli(['review', '--worktree', '--base', 'main'], { reviewEngine: createReviewEngine() }),
    ).resolves.toEqual(
      expect.objectContaining({
        exitCode: 2,
        stderr: expect.stringContaining('--base <ref> requires --committed or --all'),
      }),
    );
  });

  it('fails when committed mode is missing base', async () => {
    const result = await runCli(['review', '--committed'], { reviewEngine: createReviewEngine() });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('--base <ref> is required for --committed');
    expect(result.stderr).toContain('Try: openrev review --committed --base main');
    expect(result.stdout).toContain('--committed');
    expect(result.stdout).toContain('--base <ref>');
  });

  it('fails when all mode is missing base', async () => {
    const result = await runCli(['review', '--all'], { reviewEngine: createReviewEngine() });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('--base <ref> is required for --all');
    expect(result.stderr).toContain('Try: openrev review --all --base origin/main');
    expect(result.stdout).toContain('--all');
    expect(result.stdout).toContain('--base <ref>');
  });

  it('fails with a precise allowed-values error for invalid format values', async () => {
    const result = await runCli(['review', '--staged', '--format', 'xml'], {
      reviewEngine: createReviewEngine(),
    });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      'Invalid --format value: xml. Allowed values: text, json, agent.',
    );
    expect(result.stdout).toContain('openrev review --all --base origin/main --format json');
  });

  it('shows review command help', async () => {
    const result = await runCli(['review', '--help']);

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stderr: '',
      }),
    );
    expect(result.stdout).toContain('--staged');
    expect(result.stdout).toContain('--committed');
    expect(result.stdout).toContain('--all');
    expect(result.stdout).toContain('--base');
    expect(result.stdout).toContain('--format');
    expect(result.stdout).toContain('openrev review --committed --base main');
    expect(result.stdout).toContain('openrev review --all --base origin/main');
    expect(result.stdout).not.toContain('--branch <ref>');
  });
});
