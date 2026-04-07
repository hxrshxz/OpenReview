import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Resolve the project root package.json from either:
 * - `src/cli/version.ts`  → `../../package.json`   (source / vitest)
 * - `dist/src/cli/version.js` → `../../../package.json` (compiled output)
 */
function readPackageVersion(): string {
  const candidates = [
    join(__dirname, '../../package.json'),
    join(__dirname, '../../../package.json'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const pkg = JSON.parse(readFileSync(candidate, 'utf-8')) as { version: string };
      return pkg.version;
    }
  }

  return '0.0.0';
}

export const VERSION: string = readPackageVersion();
