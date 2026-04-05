import type { Env } from '../../config/env.js';
import { startServerRuntime, type StartServerRuntimeOptions } from '../../http/server.js';

import type { CliCommandResult } from './review.js';

export interface ServeCommandRuntime {
  readonly env?: Env;
  readonly startServerRuntime?: (options?: StartServerRuntimeOptions) => Promise<unknown>;
}

export async function runServeCommand(runtime: ServeCommandRuntime = {}): Promise<CliCommandResult> {
  await (runtime.startServerRuntime ?? startServerRuntime)({
    ...(runtime.env ? { env: runtime.env } : {}),
  });

  return {
    exitCode: 0,
    stdout: '',
    stderr: '',
  };
}
