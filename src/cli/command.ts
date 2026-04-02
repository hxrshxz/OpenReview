export interface OpenReviewCliArgs {
  readonly target: { mode: 'staged' | 'worktree' | 'branch'; baseRef?: string };
  readonly cwd?: string;
}

export function parseOpenReviewCliArgs(args: string[]): OpenReviewCliArgs {
  const cwdIndex = args.indexOf('--cwd');
  const cwd = cwdIndex >= 0 ? args[cwdIndex + 1] : undefined;

  if (args.includes('--staged')) {
    return {
      target: { mode: 'staged' },
      ...(cwd ? { cwd } : {}),
    };
  }

  if (args.includes('--worktree')) {
    return {
      target: { mode: 'worktree' },
      ...(cwd ? { cwd } : {}),
    };
  }

  const branchIndex = args.indexOf('--branch');
  if (branchIndex >= 0) {
    const baseRef = args[branchIndex + 1];
    if (!baseRef) {
      throw new Error('Branch mode requires a base ref');
    }

    return {
      target: { mode: 'branch', baseRef },
      ...(cwd ? { cwd } : {}),
    };
  }

  return {
    target: { mode: 'staged' },
    ...(cwd ? { cwd } : {}),
  };
}
