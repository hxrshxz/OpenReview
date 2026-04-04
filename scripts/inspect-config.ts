import { EnvValidationError, loadEnv } from '../src/config/env.js';
import { summarizeRuntimeConfig } from '../src/http/runtime-inspection.js';

try {
  const env = loadEnv();
  process.stdout.write(`${JSON.stringify(summarizeRuntimeConfig(env), null, 2)}\n`);
} catch (error) {
  if (error instanceof EnvValidationError) {
    process.stdout.write(
      `${JSON.stringify({
        service: 'openreview',
        status: 'invalid',
        code: error.code,
        issues: error.issues,
      }, null, 2)}\n`,
    );
    process.exitCode = 1;
  } else {
    throw error;
  }
}
