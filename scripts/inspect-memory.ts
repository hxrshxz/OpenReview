import { basename } from 'node:path';

import { buildLocalReviewRequest } from '../src/cli/local-review-request.js';

const args = process.argv.slice(2);
const cwdIndex = args.indexOf('--cwd');
const targetIndex = args.indexOf('--target');
const baseRefIndex = args.indexOf('--base-ref');
const resolvedCwd = cwdIndex >= 0 && args[cwdIndex + 1] ? args[cwdIndex + 1]! : process.cwd();
const mode = targetIndex >= 0 && args[targetIndex + 1] ? args[targetIndex + 1]! : 'worktree';
const baseRef = baseRefIndex >= 0 && args[baseRefIndex + 1] ? args[baseRefIndex + 1]! : undefined;

const request = await buildLocalReviewRequest({
  target: mode === 'branch' ? { mode: 'branch', baseRef: baseRef ?? 'main' } : mode === 'staged' ? { mode: 'staged' } : { mode: 'worktree' },
  cwd: resolvedCwd,
});

process.stdout.write(`${JSON.stringify(request.memoryContext ?? {
  repository: basename(resolvedCwd),
  status: 'empty',
}, null, 2)}\n`);
