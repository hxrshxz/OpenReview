import { fileURLToPath } from 'node:url';

import { loadEnv, type Env } from '../config/env.js';
import { createReviewProviderFromEnv } from '../review/provider-factory.js';
import { createReviewEngine, type ReviewEngine } from '../review/review-engine.js';
import { parseOpenReviewCliArgs } from './command.js';
import { buildLocalReviewRequest } from './local-review-request.js';
import { renderLocalReviewResult } from './output-renderer.js';

export async function runOpenReviewCli(
  args: string[],
  options: { reviewEngine?: ReviewEngine; env?: Env } = {},
): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const parsed = parseOpenReviewCliArgs(args);
  const reviewEngine = options.reviewEngine
    ?? createReviewEngine(createReviewProviderFromEnv({ env: options.env ?? loadEnv() }));
  const request = await buildLocalReviewRequest({
    target: parsed.target,
    ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
  });
  const result = await reviewEngine.review(request);
  const stdout = renderLocalReviewResult(result, request.memoryContext ? { memoryContext: request.memoryContext } : {});

  return {
    exitCode: result.outcome === 'failure' ? 1 : 0,
    stdout,
    stderr: '',
  };
}

async function main(): Promise<void> {
  const result = await runOpenReviewCli(process.argv.slice(2));

  if (result.stdout) {
    process.stdout.write(`${result.stdout}\n`);
  }

  if (result.stderr) {
    process.stderr.write(`${result.stderr}\n`);
  }

  process.exitCode = result.exitCode;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main();
}
