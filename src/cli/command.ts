export interface OpenReviewCliArgs {
  readonly target: { mode: 'staged' | 'worktree' | 'branch'; baseRef?: string };
  readonly cwd?: string;
}

export interface ReviewCommandOptions {
  readonly staged?: boolean;
  readonly worktree?: boolean;
  readonly branch?: string;
  readonly cwd?: string;
}

export function parseOpenReviewCliArgs(input: string[] | ReviewCommandOptions): OpenReviewCliArgs {
  const options = Array.isArray(input) ? parseRawCliArgs(input) : input;

  if (options.staged) {
    return {
      target: { mode: 'staged' },
      ...(options.cwd ? { cwd: options.cwd } : {}),
    };
  }

  if (options.worktree) {
    return {
      target: { mode: 'worktree' },
      ...(options.cwd ? { cwd: options.cwd } : {}),
    };
  }

  if (options.branch) {
    return {
      target: { mode: 'branch', baseRef: options.branch },
      ...(options.cwd ? { cwd: options.cwd } : {}),
    };
  }

  return {
    target: { mode: 'staged' },
    ...(options.cwd ? { cwd: options.cwd } : {}),
  };
}

export function validateReviewCommandOptions(options: ReviewCommandOptions): void {
  const selectedTargets = [options.staged, options.worktree, typeof options.branch === 'string'].filter(Boolean).length;

  if (selectedTargets !== 1) {
    throw new Error('Choose exactly one review target: --staged, --worktree, or --branch <ref>');
  }
}

function parseRawCliArgs(args: string[]): ReviewCommandOptions {
  const cwdIndex = args.indexOf('--cwd');
  const branchIndex = args.indexOf('--branch');
  const branch = branchIndex >= 0 ? args[branchIndex + 1] : undefined;

  if (branchIndex >= 0 && (!branch || branch.startsWith('--'))) {
    throw new Error('Branch mode requires a base ref');
  }

  return {
    staged: args.includes('--staged'),
    worktree: args.includes('--worktree'),
    ...(branch ? { branch } : {}),
    ...(cwdIndex >= 0 && args[cwdIndex + 1] ? { cwd: args[cwdIndex + 1] } : {}),
  };
}
