import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GitFixtureRepo {
  readonly cwd: string;
  cleanup(): Promise<void>;
}

export async function createGitFixtureRepo(mode: 'staged' | 'worktree' | 'branch'): Promise<GitFixtureRepo> {
  const cwd = await mkdtemp(join(tmpdir(), 'openreview-git-fixture-'));

  await mkdir(join(cwd, 'src/github'), { recursive: true });
  await mkdir(join(cwd, 'docs'), { recursive: true });

  await writeFile(join(cwd, '.openreview.yml'), [
    'instructions: Focus on auth and webhook edge cases.',
    'paths:',
    '  include:',
    '    - src/github/**',
    '  exclude:',
    '    - docs/**',
    'triggers:',
    '  automatic: true',
    '  commands: true',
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
    await writeFile(join(cwd, 'docs/readme.md'), '# docs\nchanged\n');
    await git(cwd, ['add', 'src/github/webhook-handler.ts', 'docs/readme.md']);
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

  return {
    cwd,
    async cleanup() {
      await rm(cwd, { recursive: true, force: true });
    },
  };
}

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await execFileAsync('git', args, { cwd });
  return result.stdout.trim();
}
