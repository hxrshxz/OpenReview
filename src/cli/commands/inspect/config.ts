import { EnvValidationError, loadEnv, type Env } from '../../../config/env.js';
import { summarizeRuntimeConfig } from '../../../http/runtime-inspection.js';

import type { CliCommandResult } from '../review.js';

export interface InspectConfigCommandRuntime {
  readonly env?: Env;
}

export async function runInspectConfigCommand(runtime: InspectConfigCommandRuntime = {}): Promise<CliCommandResult> {
  try {
    const env = runtime.env ?? loadEnv();

    return {
      exitCode: 0,
      stdout: JSON.stringify(summarizeRuntimeConfig(env), null, 2),
      stderr: '',
    };
  } catch (error) {
    if (error instanceof EnvValidationError) {
      return {
        exitCode: 1,
        stdout: JSON.stringify({
          service: 'openreview',
          status: 'invalid',
          code: error.code,
          issues: error.issues,
        }, null, 2),
        stderr: '',
      };
    }

    throw error;
  }
}
