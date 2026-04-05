import type { FastifyInstance } from 'fastify';
import type { Logger } from '../observability/logger.js';

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 25_000;

export interface ShutdownDependencies {
  readonly app: FastifyInstance;
  readonly logger: Logger;
  readonly closeDatabase?: () => void;
  readonly drain?: () => Promise<void>;
  readonly timeoutMs?: number;
}

export function installGracefulShutdown(deps: ShutdownDependencies): () => void {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  let shutdownInProgress = false;

  const shutdown = async (signal: string) => {
    if (shutdownInProgress) {
      return;
    }

    shutdownInProgress = true;
    deps.logger.info('server.shutdown_started', { signal });

    const forceExitTimer = setTimeout(() => {
      deps.logger.error('server.shutdown_timeout', {
        signal,
        timeoutMs,
      });
      process.exit(1);
    }, timeoutMs);

    forceExitTimer.unref();

    try {
      await deps.app.close();
      deps.logger.info('server.http_closed', { signal });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.logger.error('server.http_close_failed', { signal, error: message });
    }

    if (deps.drain) {
      try {
        deps.logger.info('server.draining', { signal });
        await deps.drain();
        deps.logger.info('server.drain_complete', { signal });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        deps.logger.error('server.drain_failed', { signal, error: message });
        clearTimeout(forceExitTimer);
        process.exit(1);
        return;
      }
    }

    try {
      deps.closeDatabase?.();
      deps.logger.info('server.db_closed', { signal });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.logger.error('server.db_close_failed', { signal, error: message });
    }

    deps.logger.info('server.shutdown_complete', { signal });
    clearTimeout(forceExitTimer);
    process.exit(0);
  };

  const onSigterm = () => void shutdown('SIGTERM');
  const onSigint = () => void shutdown('SIGINT');

  process.on('SIGTERM', onSigterm);
  process.on('SIGINT', onSigint);

  return () => {
    process.off('SIGTERM', onSigterm);
    process.off('SIGINT', onSigint);
  };
}
