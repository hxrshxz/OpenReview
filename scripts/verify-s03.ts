import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { runCli } from '../src/cli/program.js';
import type { ReviewEngine, ReviewResult } from '../src/review/review-engine.js';

const execFileAsync = promisify(execFile);

const reviewEngine: ReviewEngine = {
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

const stagedRepo = await createGitFixtureRepo('staged');
const worktreeRepo = await createGitFixtureRepo('worktree');
const committedRepo = await createGitFixtureRepo('branch');
const allRepo = await createGitFixtureRepo('branch');

try {
  const staged = await runCli(['review', '--staged', '--cwd', stagedRepo], { reviewEngine });
  const worktree = await runCli(['review', '--worktree', '--cwd', worktreeRepo], { reviewEngine });
  const committed = await runCli(
    ['review', '--committed', '--base', 'main', '--format', 'json', '--cwd', committedRepo],
    {
      reviewEngine,
    },
  );

  await writeFile(
    join(allRepo, 'src/github/webhook-handler.ts'),
    [
      'export function verifySignature(signature: string, rawBody: string) {',
      '  const normalized = rawBody.trim();',
      '  const accepted = signature === normalized;',
      '  return accepted;',
      '}',
      '',
    ].join('\n'),
  );

  const all = await runCli(
    ['review', '--all', '--base', 'main', '--format', 'agent', '--cwd', allRepo],
    {
      reviewEngine,
    },
  );
  const help = await runCli(['review', '--help']);

  assert.equal(staged.exitCode, 0, 'staged review should succeed');
  assert.equal(worktree.exitCode, 0, 'worktree review should succeed');
  assert.equal(committed.exitCode, 0, 'committed review should succeed');
  assert.equal(all.exitCode, 0, 'all review should succeed');
  assert.equal(help.exitCode, 0, 'review help should succeed');
  assert.match(staged.stdout, /OpenReview/, 'staged output should render local result');
  assert.match(worktree.stdout, /OpenReview/, 'worktree output should render local result');
  assert.equal(staged.stderr, '', 'staged review should not write stderr');
  assert.equal(worktree.stderr, '', 'worktree review should not write stderr');
  assert.equal(committed.stderr, '', 'committed review should not write stderr');
  assert.equal(all.stderr, '', 'all review should not write stderr');
  assert.equal(help.stderr, '', 'review help should not write stderr');

  const committedPayload = JSON.parse(committed.stdout) as {
    target: { mode: string; baseRef?: string };
    result: { outcome: string };
  };

  assert.equal(
    committedPayload.target.mode,
    'committed',
    'committed review should report committed target mode',
  );
  assert.equal(committedPayload.target.baseRef, 'main', 'committed review should report base ref');
  assert.equal(
    committedPayload.result.outcome,
    'success',
    'committed review should report success in json mode',
  );

  assert.match(all.stdout, /OpenReview Agent Report/, 'all review should use agent output');
  assert.match(all.stdout, /Target: all \(base=main\)/, 'all review should report all mode target');
  assert.match(all.stdout, /Outcome: success/, 'all review should report success');
  assert.match(
    help.stdout,
    /openrev review --committed --base main/,
    'review help should show committed example',
  );
  assert.match(
    help.stdout,
    /openrev review --all --base origin\/main/,
    'review help should show all example',
  );
  assert.doesNotMatch(
    help.stdout,
    /--branch <ref>/,
    'review help should not expose legacy branch mode',
  );

  process.stdout.write(
    'S03 verification passed: the public review command covers staged, worktree, committed/json, and all/agent parity surfaces.\n',
  );
} finally {
  await Promise.all([
    rm(stagedRepo, { recursive: true, force: true }),
    rm(worktreeRepo, { recursive: true, force: true }),
    rm(committedRepo, { recursive: true, force: true }),
    rm(allRepo, { recursive: true, force: true }),
  ]);
}

async function createGitFixtureRepo(mode: 'staged' | 'worktree' | 'branch'): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'openreview-verify-s03-'));
  await mkdir(join(cwd, 'src/github'), { recursive: true });
  await mkdir(join(cwd, 'docs'), { recursive: true });

  await writeFile(
    join(cwd, '.openreview.yml'),
    [
      'instructions: Focus on auth and webhook edge cases.',
      'paths:',
      '  include:',
      '    - src/github/**',
      '  exclude:',
      '    - docs/**',
      'limits:',
      '  maxFiles: 50',
      '  maxDiffLines: 1200',
      '',
    ].join('\n'),
  );
  await writeFile(
    join(cwd, 'src/github/webhook-handler.ts'),
    [
      'export function verifySignature(signature: string, rawBody: string) {',
      '  return signature === rawBody;',
      '}',
      '',
    ].join('\n'),
  );
  await writeFile(join(cwd, 'docs/readme.md'), '# docs\n');

  await git(cwd, ['init', '-b', 'main']);
  await git(cwd, ['config', 'user.email', 'test@example.com']);
  await git(cwd, ['config', 'user.name', 'OpenReview Test']);
  await git(cwd, ['add', '.']);
  await git(cwd, ['commit', '-m', 'initial']);

  if (mode === 'staged') {
    await writeFile(
      join(cwd, 'src/github/webhook-handler.ts'),
      [
        'export function verifySignature(signature: string, rawBody: string) {',
        '  const accepted = signature === rawBody;',
        '  return accepted;',
        '}',
        '',
      ].join('\n'),
    );
    await git(cwd, ['add', 'src/github/webhook-handler.ts']);
  } else if (mode === 'worktree') {
    await writeFile(
      join(cwd, 'src/github/webhook-handler.ts'),
      [
        'export function verifySignature(signature: string, rawBody: string) {',
        '  const accepted = signature === rawBody;',
        '  return accepted;',
        '}',
        '',
      ].join('\n'),
    );
  } else {
    await git(cwd, ['checkout', '-b', 'feature/local-review']);
    await writeFile(
      join(cwd, 'src/github/webhook-handler.ts'),
      [
        'export function verifySignature(signature: string, rawBody: string) {',
        '  const accepted = signature === rawBody;',
        '  return accepted;',
        '}',
        '',
      ].join('\n'),
    );
    await git(cwd, ['add', 'src/github/webhook-handler.ts']);
    await git(cwd, ['commit', '-m', 'feature change']);
  }

  return cwd;
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, { cwd });
}
