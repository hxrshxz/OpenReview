import { spinner } from '@clack/prompts';

import { loadEnv, type Env } from '../../config/env.js';
import { createReviewProviderFromEnv } from '../../review/provider-factory.js';
import { createReviewEngine, type ReviewEngine } from '../../review/review-engine.js';
import { parseOpenReviewCliArgs, type ReviewCommandOptions, validateReviewCommandOptions } from '../command.js';
import { buildLocalReviewRequest } from '../local-review-request.js';
import { renderLocalReviewResult } from '../output-renderer.js';

export interface CliCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export async function runReviewCommand(
  options: ReviewCommandOptions,
  runtime: { reviewEngine?: ReviewEngine; env?: Env } = {},
): Promise<CliCommandResult> {
  validateReviewCommandOptions(options);

  const parsed = parseOpenReviewCliArgs(options);
  const reviewEngine = runtime.reviewEngine
    ?? createReviewEngine(createReviewProviderFromEnv({ env: runtime.env ?? loadEnv() }));
  const request = await buildLocalReviewRequest({
    target: parsed.target,
    ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
  });
  const useSpinner = (!parsed.format || parsed.format === 'text') && process.stdout.isTTY === true;
  const s = useSpinner ? spinner() : undefined;
  s?.start('Analyzing changes...');

  let result;
  try {
    result = await reviewEngine.review(request);
    const n = result.findings.length;
    s?.stop(`Found ${n} ${n === 1 ? 'finding' : 'findings'}`);
  } catch (error) {
    s?.error('Review failed');
    throw error;
  }

  return {
    exitCode: result.outcome === 'failure' ? 1 : 0,
    stdout: renderLocalReviewResult(result, {
      ...(request.memoryContext ? { memoryContext: request.memoryContext } : {}),
      target: {
        mode: parsed.target.mode,
        ...(parsed.target.baseRef ? { baseRef: parsed.target.baseRef } : {}),
        ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
      },
      ...(parsed.format ? { format: parsed.format } : {}),
    }),
    stderr: '',
  };
}
