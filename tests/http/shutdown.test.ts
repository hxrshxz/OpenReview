import { afterEach, describe, expect, it, vi } from 'vitest';

import { installGracefulShutdown } from '../../src/http/shutdown.js';
import type { Logger } from '../../src/observability/logger.js';

describe('installGracefulShutdown', () => {
  const info = vi.fn();
  const warn = vi.fn();
  const error = vi.fn();
  const logger: Logger = { info, warn, error };

  afterEach(() => {
    vi.restoreAllMocks();
    info.mockReset();
    warn.mockReset();
    error.mockReset();
  });

  it('exits non-zero and does not log shutdown completion when drain fails', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => undefined as never) as typeof process.exit);
    const cleanup = installGracefulShutdown({
      app: {
        close: vi.fn().mockResolvedValue(undefined),
      } as any,
      logger,
      drain: vi.fn().mockRejectedValue(new Error('drain timed out')),
      closeDatabase: vi.fn(),
      timeoutMs: 1000,
    });

    process.emit('SIGTERM');

    await vi.waitFor(() => {
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    expect(error).toHaveBeenCalledWith('server.drain_failed', {
      signal: 'SIGTERM',
      error: 'drain timed out',
    });
    expect(info).not.toHaveBeenCalledWith('server.db_closed', { signal: 'SIGTERM' });
    expect(info).not.toHaveBeenCalledWith('server.shutdown_complete', { signal: 'SIGTERM' });

    cleanup();
  });
});
