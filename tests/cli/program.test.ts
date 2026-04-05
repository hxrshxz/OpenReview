import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { runCli } from '../../src/cli/program.js';

describe('command CLI program', () => {
  it('keeps package wiring pointed at the real CLI entrypoint', async () => {
    const packageJson = JSON.parse(
      await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as {
      scripts?: Record<string, string>;
      bin?: Record<string, string>;
    };

    expect(packageJson.bin).toEqual({
      openreview: 'dist/src/cli/index.js',
    });
    expect(packageJson.scripts?.openreview).toBe('tsx src/cli/index.ts');
    expect(packageJson.scripts?.['review:local']).toBe('npm run openreview -- review');
    expect(packageJson.scripts?.['inspect:config']).toBe('npm run openreview -- inspect config');
    expect(packageJson.scripts?.['inspect:memory']).toBe('npm run openreview -- inspect memory');
    expect(packageJson.scripts?.['inspect:runs']).toBe('npm run openreview -- inspect runs');
  });

  it('keeps legacy inspect scripts as thin CLI adapters', async () => {
    const inspectConfigScript = await readFile(
      new URL('../../scripts/inspect-config.ts', import.meta.url),
      'utf8',
    );
    const inspectMemoryScript = await readFile(
      new URL('../../scripts/inspect-memory.ts', import.meta.url),
      'utf8',
    );
    const inspectRunsScript = await readFile(
      new URL('../../scripts/inspect-runs.ts', import.meta.url),
      'utf8',
    );

    expect(inspectConfigScript).toContain("runCli(['inspect', 'config'])");
    expect(inspectMemoryScript).toContain("runCli(['inspect', 'memory', ...process.argv.slice(2)])");
    expect(inspectRunsScript).toContain("runCli(['inspect', 'runs'])");
  });

  it('shows top-level help with review, serve, and inspect', async () => {
    await expect(runCli(['--help'])).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('review'),
      }),
    );

    const result = await runCli(['--help']);
    expect(result.stdout).toContain('serve');
    expect(result.stdout).toContain('inspect');
    expect(result.stderr).toBe('');
  });

  it('shows inspect subcommand help with config, memory, and runs', async () => {
    const result = await runCli(['inspect', '--help']);

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('config'),
        stderr: '',
      }),
    );
    expect(result.stdout).toContain('memory');
    expect(result.stdout).toContain('runs');
  });

  it('fails with top-level help when no subcommand is provided', async () => {
    await expect(runCli([])).resolves.toEqual(
      expect.objectContaining({
        exitCode: 1,
        stderr: expect.stringContaining('Missing command'),
      }),
    );

    const result = await runCli([]);
    expect(result.stdout).toContain('review');
    expect(result.stdout).toContain('serve');
    expect(result.stdout).toContain('inspect');
  });

  it('fails with a concise usage error for an unknown subcommand', async () => {
    const result = await runCli(['unknown']);

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 1,
        stderr: expect.stringContaining('Unknown command: unknown'),
      }),
    );
    expect(result.stdout).toContain('review');
  });
});
