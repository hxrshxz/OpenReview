import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface LocalDiffTarget {
  readonly mode: 'staged' | 'worktree' | 'committed' | 'all';
  readonly baseRef?: string;
}

export class LocalGitError extends Error {
  readonly code = 'LOCAL_GIT_FAILED';

  constructor(message: string) {
    super(message);
    this.name = 'LocalGitError';
  }
}

export async function collectLocalGitDiff(
  target: LocalDiffTarget,
  options: { cwd?: string } = {},
): Promise<{
  repository: string;
  headRef: string;
  headSha: string;
  title: string;
  body: string;
  diff: string;
  files: Array<{ path: string; additions: number; deletions: number }>;
}> {
  const cwd = options.cwd ?? process.cwd();
  const repositoryRoot = await git(cwd, ['rev-parse', '--show-toplevel']);
  const headRef = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const headSha = await git(cwd, ['rev-parse', 'HEAD']);
  const diffRangeArgs = toDiffArgs(target);

  const [diff, numstat] = await Promise.all([
    git(cwd, ['diff', '--no-ext-diff', '--unified=3', ...diffRangeArgs]),
    git(cwd, ['diff', '--no-ext-diff', '--numstat', ...diffRangeArgs]),
  ]);

  return {
    repository: basename(repositoryRoot),
    headRef,
    headSha,
    title: `Local review (${target.mode})`,
    body: `Generated from ${target.mode} diff in ${basename(repositoryRoot)}.`,
    diff,
    files: parseNumstat(numstat),
  };
}

function toDiffArgs(target: LocalDiffTarget): string[] {
  if (target.mode === 'staged') {
    return ['--cached'];
  }

  if (target.mode === 'worktree') {
    return [];
  }

  if (!target.baseRef) {
    throw new LocalGitError(`${target.mode} review mode requires a baseRef`);
  }

  if (target.mode === 'all') {
    return [target.baseRef];
  }

  return [`${target.baseRef}...HEAD`];
}

function parseNumstat(
  output: string,
): Array<{ path: string; additions: number; deletions: number }> {
  if (output.trim() === '') {
    return [];
  }

  return output
    .trim()
    .split('\n')
    .map((line) => {
      const [rawAdditions, rawDeletions, path] = line.split('\t');
      if (!path) {
        throw new LocalGitError(`Unexpected git numstat output: ${line}`);
      }

      return {
        path,
        additions: rawAdditions === '-' ? 0 : Number(rawAdditions),
        deletions: rawDeletions === '-' ? 0 : Number(rawDeletions),
      };
    });
}

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const result = await execFileAsync('git', args, { cwd, maxBuffer: 10 * 1024 * 1024 });
    return result.stdout.trim();
  } catch (error) {
    throw new LocalGitError(error instanceof Error ? error.message : 'git command failed');
  }
}
