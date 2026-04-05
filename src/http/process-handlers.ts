import type { Logger } from '../observability/logger.js';

export function installProcessErrorHandlers(logger: Logger): void {
  process.on('unhandledRejection', (reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    const stack = reason instanceof Error ? reason.stack : undefined;
    logger.error('process.unhandled_rejection', {
      error: message,
      ...(stack ? { stack } : {}),
    });
    process.exit(1);
  });

  process.on('uncaughtException', (error: Error) => {
    logger.error('process.uncaught_exception', {
      error: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    });
    process.exit(1);
  });
}
