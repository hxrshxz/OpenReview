import type { Logger } from '../observability/logger.js';

export function installProcessErrorHandlers(logger: Logger): () => void {
  const onUnhandledRejection = (reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    const stack = reason instanceof Error ? reason.stack : undefined;
    logger.error('process.unhandled_rejection', {
      error: message,
      ...(stack ? { stack } : {}),
    });
    process.exit(1);
  };

  const onUncaughtException = (error: Error) => {
    logger.error('process.uncaught_exception', {
      error: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    });
    process.exit(1);
  };

  process.on('unhandledRejection', onUnhandledRejection);
  process.on('uncaughtException', onUncaughtException);

  return () => {
    process.off('unhandledRejection', onUnhandledRejection);
    process.off('uncaughtException', onUncaughtException);
  };
}
