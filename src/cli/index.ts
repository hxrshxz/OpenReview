#!/usr/bin/env node

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import pc from 'picocolors';

import { runCli } from './program.js';

function printBanner(): void {
  if (!process.stdout.isTTY) return;
  const name = pc.bold(pc.cyan('OpenReview'));
  const ver = pc.dim('v0.1.0');
  const tagline = pc.dim('AI-Powered Code Review');
  process.stdout.write(`\n  ${name} ${ver}  ${tagline}\n\n`);
}

async function main(): Promise<void> {
  try {
    const args = process.argv.slice(2);
    const firstArg = args[0];
    const isReview = firstArg === 'review' || (firstArg && !['serve', 'inspect', '--help', '-h', '--version', '-v'].includes(firstArg));

    if (isReview) {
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

if (
  process.argv[1]
  && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])
) {
  void main();
}
