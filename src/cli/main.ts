import type { Env } from '../config/env.js';
import type { ReviewEngine } from '../review/review-engine.js';

import { runCli } from './program.js';

export async function runOpenReviewCli(
  args: string[],
  options: { reviewEngine?: ReviewEngine; env?: Env } = {},
): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const reviewArgs = translateLegacyReviewArgs(args);

  return runCli(['review', ...reviewArgs], options);
}

function translateLegacyReviewArgs(args: string[]): string[] {
  const branchIndex = args.indexOf('--branch');

  if (branchIndex >= 0) {
    const branch = args[branchIndex + 1];
    if (!branch) {
      return args;
    }

    return [
      ...args.slice(0, branchIndex),
      '--committed',
      '--base',
      branch,
      ...args.slice(branchIndex + 2),
    ];
  }

  return args.some((arg) => arg === '--staged' || arg === '--worktree' || arg === '--committed' || arg === '--all')
    ? args
    : ['--staged', ...args];
}
