import { basename } from 'node:path';

import { buildLocalReviewRequest } from '../../local-review-request.js';

import type { CliCommandResult } from '../review.js';

export interface InspectMemoryCommandOptions {
  readonly cwd?: string;
  readonly target?: 'staged' | 'worktree' | 'branch';
  readonly baseRef?: string;
}

export async function runInspectMemoryCommand(options: InspectMemoryCommandOptions = {}): Promise<CliCommandResult> {
  const cwd = options.cwd ?? process.cwd();
  const target = options.target ?? 'worktree';
  const request = await buildLocalReviewRequest({
    target: target === 'branch'
      ? { mode: 'branch', baseRef: options.baseRef ?? 'main' }
      : target === 'staged'
        ? { mode: 'staged' }
        : { mode: 'worktree' },
    cwd,
  });
  const payload = request.memoryContext ?? {
    repository: basename(cwd),
    status: 'empty',
  };

  return {
    exitCode: 0,
    stdout: JSON.stringify(payload, null, 2),
    stderr: '',
  };
}
