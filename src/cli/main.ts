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
  const reviewArgs = args.some((arg) => arg === '--staged' || arg === '--worktree' || arg === '--branch')
    ? args
    : ['--staged', ...args];

  return runCli(['review', ...reviewArgs], options);
}
