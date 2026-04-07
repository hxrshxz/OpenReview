import { execFile } from 'node:child_process';
import { mkdtemp, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { runCli } from '../../src/cli/program.js';

const execFileAsync = promisify(execFile);

describe('command CLI program', () => {
  it('keeps package wiring pointed at the real CLI entrypoint', async () => {
    const packageJson = JSON.parse(
      await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as {
      scripts?: Record<string, string>;
      bin?: Record<string, string>;
    };

    expect(packageJson.bin).toEqual({
      openrev: 'dist/src/cli/index.js',
    });
    expect(packageJson.scripts?.openrev).toBe('tsx src/cli/index.ts');
    expect(packageJson.scripts?.['review:local']).toBe('npm run openrev -- review');
    expect(packageJson.scripts?.['inspect:config']).toBe('npm run openrev -- inspect config');
    expect(packageJson.scripts?.['inspect:memory']).toBe('npm run openrev -- inspect memory');
    expect(packageJson.scripts?.['inspect:runs']).toBe('npm run openrev -- inspect runs');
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
    expect(inspectMemoryScript).toContain(
      "runCli(['inspect', 'memory', ...process.argv.slice(2)])",
    );
    expect(inspectRunsScript).toContain("runCli(['inspect', 'runs'])");
  });

  it('keeps the source CLI entrypoint executable as a node script', async () => {
    const cliEntry = await readFile(new URL('../../src/cli/index.ts', import.meta.url), 'utf8');

    expect(cliEntry.startsWith('#!/usr/bin/env node\n')).toBe(true);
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

  it('documents the public review surface without branch mode in review help', async () => {
    const result = await runCli(['review', '--help']);

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stderr: '',
      }),
    );
    expect(result.stdout).toContain('openrev review --staged');
    expect(result.stdout).toContain('openrev review --committed --base main');
    expect(result.stdout).toContain('openrev review --all --base origin/main --format json');
    expect(result.stdout).toContain('openrev review --worktree --format agent');
    expect(result.stdout).not.toContain('--branch <ref>');
  });

  it('shows concise review descriptions and copy-paste examples in review help', async () => {
    const result = await runCli(['review', '--help']);

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stderr: '',
      }),
    );
    expect(result.stdout).toContain('Review staged changes from git diff --cached');
    expect(result.stdout).toContain('Review unstaged tracked changes from git diff');
    expect(result.stdout).toContain('Review committed changes relative to a base ref');
    expect(result.stdout).toContain('Review all tracked changes relative to a base ref');
    expect(result.stdout).toContain('Render review output as text, json, or agent');
    expect(result.stdout).toContain('openrev review --staged');
    expect(result.stdout).toContain('openrev review --committed --base main');
    expect(result.stdout).toContain('openrev review --all --base origin/main --format json');
    expect(result.stdout).toContain('openrev review --worktree --format agent');
  });

  it('keeps the source CLI entrypoint help aligned with runCli help text', async () => {
    const cliEntry = fileURLToPath(new URL('../../src/cli/index.ts', import.meta.url));
    const sourceHelp = await runCli(['review', '--help']);
    const builtHelp = await execFileAsync('node', [
      '--import',
      'tsx',
      cliEntry,
      'review',
      '--help',
    ]);

    expect(sourceHelp).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stderr: '',
      }),
    );
    expect(builtHelp.stderr).toBe('');
    expect(builtHelp.stdout).toContain('openrev review --committed --base main');
    expect(builtHelp.stdout).toContain('openrev review --all --base origin/main --format json');
    expect(builtHelp.stdout).toContain('openrev review --worktree --format agent');
    expect(builtHelp.stdout).toContain('Review staged changes from git diff --cached');
    expect(builtHelp.stdout).toContain('Review unstaged tracked changes from git diff');
    expect(builtHelp.stdout.trim()).toBe(sourceHelp.stdout.trim());
  });

  it('runs when invoked through a symlinked CLI entrypoint path', async () => {
    const cliEntry = fileURLToPath(new URL('../../src/cli/index.ts', import.meta.url));
    const tempDir = await mkdtemp(join(tmpdir(), 'openrev-cli-link-'));
    const linkedEntry = join(tempDir, 'openrev');
    await symlink(cliEntry, linkedEntry);

    const result = await execFileAsync('node', ['--import', 'tsx', linkedEntry, '--help']);

    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('review');
    expect(result.stdout).toContain('inspect');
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
