#!/usr/bin/env node

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { disableColor } from './ui/color.js';

// ── Handle --no-color flag BEFORE importing picocolors ─────────
// picocolors evaluates NO_COLOR at import time, so we must set it
// before the first `import pc from 'picocolors'` is resolved.
const rawArgs = process.argv.slice(2);
if (rawArgs.includes('--no-color')) {
  disableColor();
}

// Dynamic imports so picocolors sees the updated env
const { default: pc } = await import('picocolors');
const { runCli } = await import('./program.js');
const { VERSION } = await import('./version.js');

function printBanner(): void {
  if (!process.stdout.isTTY) return;
  const name = pc.bold(pc.cyan('OpenReview'));
  const cmd = pc.dim('(openrev)');
  const ver = pc.dim(`v${VERSION}`);
  const tagline = pc.dim('AI-Powered Code Review');
  process.stdout.write(`\n  ${name} ${cmd} ${ver}  ${tagline}\n\n`);
}

async function main(): Promise<void> {
  try {
    const args = process.argv.slice(2);
    const firstArg = args[0];
    const isReview =
      firstArg === 'review' ||
      (firstArg &&
        !['serve', 'inspect', 'completion', '--help', '-h', '--version', '-v'].includes(firstArg));
    const isQuiet = args.includes('--quiet') || args.includes('-q');

    if (isReview && !isQuiet) {
      printBanner();
    }

    const result = await runCli(args);

    if (result.stdout) {
      process.stdout.write(`${result.stdout}\n`);
    }

    if (result.stderr) {
      process.stderr.write(`${result.stderr}\n`);
    }

    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  void main();
}
