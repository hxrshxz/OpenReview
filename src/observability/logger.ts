export interface LogFields {
  readonly [key: string]: string | number | boolean | null | undefined;
}

export interface Logger {
  info(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

export function createLogger(options: { now?: () => Date } = {}): Logger {
  const now = options.now ?? (() => new Date());

  return {
    info(event, fields) {
      write('info', event, fields, now);
    },
    error(event, fields) {
      write('error', event, fields, now);
    },
  };
}

function write(level: 'info' | 'error', event: string, fields: LogFields | undefined, now: () => Date) {
  const payload = {
    timestamp: now().toISOString(),
    level,
    event,
    ...(fields ?? {}),
  };

  const line = JSON.stringify(payload);
  if (level === 'error') {
    process.stderr.write(`${line}\n`);
    return;
  }

  process.stdout.write(`${line}\n`);
}
