import type { FastifyInstance } from 'fastify';
import type { Logger } from '../observability/logger.js';

const GRACEFUL_SHUTDOWN_TIMEOUT_MS = 25_000;

export interface ShutdownDependencies {
  readonly app: FastifyInstance;
  readonly logger: Logger;
  readonly closeDatabase?: () => void;
}

export function installGracefulShutdown(deps: ShutdownDependencies): void {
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
        timeoutMs: GRACEFUL_SHUTDOWN_TIMEOUT_MS,
      });
      process.exit(1);
    }, GRACEFUL_SHUTDOWN_TIMEOUT_MS);

    forceExitTimer.unref();

    try {
      await deps.app.close();
      deps.logger.info('server.http_closed', { signal });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.logger.error('server.http_close_failed', { signal, error: message });
    }

    try {
      deps.closeDatabase?.();
      deps.logger.info('server.db_closed', { signal });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.logger.error('server.db_close_failed', { signal, error: message });
    }

    deps.logger.info('server.shutdown_complete', { signal });
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
