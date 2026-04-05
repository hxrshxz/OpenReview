import { basename } from 'node:path';

import { buildLocalReviewRequest } from '../../local-review-request.js';

import type { CliCommandResult } from '../review.js';

export interface InspectMemoryCommandOptions {
  readonly cwd?: string;
  readonly target?: 'staged' | 'worktree' | 'committed' | 'all' | 'branch';
  readonly baseRef?: string;
}

export async function runInspectMemoryCommand(options: InspectMemoryCommandOptions = {}): Promise<CliCommandResult> {
  const cwd = options.cwd ?? process.cwd();
  const target = options.target ?? 'worktree';
  const request = await buildLocalReviewRequest({
    target: target === 'staged'
        ? { mode: 'staged' }
        : target === 'branch' || target === 'committed'
          ? { mode: 'committed', baseRef: options.baseRef ?? 'main' }
          : target === 'all'
            ? { mode: 'all', baseRef: options.baseRef ?? 'main' }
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
