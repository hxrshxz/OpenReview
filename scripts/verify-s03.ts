import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { runOpenReviewCli } from '../src/cli/main.js';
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
const branchRepo = await createGitFixtureRepo('branch');

try {
  const staged = await runOpenReviewCli(['--staged', '--cwd', stagedRepo], { reviewEngine });
  const worktree = await runOpenReviewCli(['--worktree', '--cwd', worktreeRepo], { reviewEngine });
  const branch = await runOpenReviewCli(['--branch', 'main', '--cwd', branchRepo], { reviewEngine });

  assert.equal(staged.exitCode, 0, 'staged review should succeed');
  assert.equal(worktree.exitCode, 0, 'worktree review should succeed');
  assert.equal(branch.exitCode, 0, 'branch review should succeed');
  assert.match(staged.stdout, /OpenReview/, 'staged output should render local result');
  assert.match(worktree.stdout, /OpenReview/, 'worktree output should render local result');
  assert.match(branch.stdout, /OpenReview/, 'branch output should render local result');

  process.stdout.write('S03 verification passed: staged, worktree, and branch local review modes use the shared CLI review path.\n');
} finally {
  await Promise.all([
    rm(stagedRepo, { recursive: true, force: true }),
    rm(worktreeRepo, { recursive: true, force: true }),
    rm(branchRepo, { recursive: true, force: true }),
  ]);
}

async function createGitFixtureRepo(mode: 'staged' | 'worktree' | 'branch'): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'openreview-verify-s03-'));
  await mkdir(join(cwd, 'src/github'), { recursive: true });
  await mkdir(join(cwd, 'docs'), { recursive: true });

  await writeFile(join(cwd, '.openreview.yml'), [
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
  ].join('\n'));
  await writeFile(join(cwd, 'src/github/webhook-handler.ts'), [
    'export function verifySignature(signature: string, rawBody: string) {',
    '  return signature === rawBody;',
    '}',
    '',
  ].join('\n'));
  await writeFile(join(cwd, 'docs/readme.md'), '# docs\n');

  await git(cwd, ['init', '-b', 'main']);
  await git(cwd, ['config', 'user.email', 'test@example.com']);
  await git(cwd, ['config', 'user.name', 'OpenReview Test']);
  await git(cwd, ['add', '.']);
  await git(cwd, ['commit', '-m', 'initial']);

  if (mode === 'staged') {
    await writeFile(join(cwd, 'src/github/webhook-handler.ts'), [
      'export function verifySignature(signature: string, rawBody: string) {',
      '  const accepted = signature === rawBody;',
      '  return accepted;',
      '}',
      '',
    ].join('\n'));
    await git(cwd, ['add', 'src/github/webhook-handler.ts']);
  } else if (mode === 'worktree') {
    await writeFile(join(cwd, 'src/github/webhook-handler.ts'), [
      'export function verifySignature(signature: string, rawBody: string) {',
      '  const accepted = signature === rawBody;',
      '  return accepted;',
      '}',
      '',
    ].join('\n'));
  } else {
    await git(cwd, ['checkout', '-b', 'feature/local-review']);
    await writeFile(join(cwd, 'src/github/webhook-handler.ts'), [
      'export function verifySignature(signature: string, rawBody: string) {',
      '  const accepted = signature === rawBody;',
      '  return accepted;',
      '}',
      '',
    ].join('\n'));
    await git(cwd, ['add', 'src/github/webhook-handler.ts']);
    await git(cwd, ['commit', '-m', 'feature change']);
  }

  return cwd;
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, { cwd });
}
