import { loadEnv } from '../config/env.js';
import { createOpenRouterProvider } from '../review/openrouter-provider.js';
import { createReviewEngine, type ReviewEngine } from '../review/review-engine.js';
import { buildLocalReviewRequest } from './local-review-request.js';
import { renderLocalReviewResult } from './output-renderer.js';

export async function runOpenReviewCli(
  args: string[],
  options: { reviewEngine?: ReviewEngine } = {},
): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const parsed = parseArgs(args);
  const reviewEngine = options.reviewEngine ?? createReviewEngine(createOpenRouterProvider({ env: loadEnv() }));
  const request = await buildLocalReviewRequest({
    target: parsed.target,
    ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
  });
  const result = await reviewEngine.review(request);
  const stdout = renderLocalReviewResult(result);

  return {
    exitCode: result.outcome === 'failure' ? 1 : 0,
    stdout,
    stderr: '',
  };
}

function parseArgs(args: string[]): {
  target: { mode: 'staged' | 'worktree' | 'branch'; baseRef?: string };
  cwd?: string;
} {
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
