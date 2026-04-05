import { describe, expect, it, vi } from 'vitest';

import { runCli } from '../../src/cli/program.js';

describe('serve CLI command', () => {
  it('shows serve command help', async () => {
    await expect(runCli(['serve', '--help'])).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('Start the OpenReview server'),
        stderr: '',
      }),
    );
  });

  it('calls the shared server startup path exactly once', async () => {
    const startServerRuntime = vi.fn(async () => ({
      env: { PORT: 3000, NODE_ENV: 'test' },
      logger: { info: vi.fn() },
    }));

    const result = await runCli(['serve'], {
      startServerRuntime,
    });

    expect(result).toEqual({
      exitCode: 0,
      stdout: '',
      stderr: '',
    });
    expect(startServerRuntime).toHaveBeenCalledTimes(1);
  });

  it('surfaces startup failures through the shared CLI error path', async () => {
    const startServerRuntime = vi.fn(async () => {
      throw new Error('Port already in use');
    });

    await expect(runCli(['serve'], { startServerRuntime })).resolves.toEqual({
      exitCode: 1,
      stdout: '',
      stderr: 'Port already in use',
    });
    expect(startServerRuntime).toHaveBeenCalledTimes(1);
  });
});
