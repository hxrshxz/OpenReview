import { runCli } from '../src/cli/program.js';

const result = await runCli(['inspect', 'config']);

if (result.stdout) {
  process.stdout.write(`${result.stdout}\n`);
}

if (result.stderr) {
  process.stderr.write(`${result.stderr}\n`);
}

process.exitCode = result.exitCode;
