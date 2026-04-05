export interface RetryOptions {
  readonly maxRetries: number;
  readonly retryableStatusCodes?: readonly number[];
  readonly onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
}

const DEFAULT_RETRYABLE_STATUS_CODES: readonly number[] = [429, 500, 502, 503, 504, 529];

export class HttpStatusError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;

  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
    this.headers = headers;
  }
}

export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const retryableCodes = options.retryableStatusCodes ?? DEFAULT_RETRYABLE_STATUS_CODES;

  let lastError: unknown;

  for (let attempt = 0; attempt <= options.maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (attempt >= options.maxRetries) {
        break;
      }

      // Non-HTTP errors (network failures, timeouts, DNS) are always retried
      // HTTP errors are only retried if status is in retryableStatusCodes
      if (error instanceof HttpStatusError) {
        if (!retryableCodes.includes(error.status)) {
          throw error; // Non-retryable HTTP error (401, 403, 400) — fail immediately
        }
      }
      // All other errors (network, timeout) fall through to retry

      let delayMs: number;

      if (error instanceof HttpStatusError) {
        const retryAfter = parseRetryAfterMs(error.headers);
        delayMs = retryAfter ?? calculateBackoffMs(attempt);
      } else {
        delayMs = calculateBackoffMs(attempt);
      }

      options.onRetry?.(attempt, error, delayMs);
      await sleep(delayMs);
    }
  }

  throw lastError;
}

export function parseRetryAfterMs(headers: Record<string, string>): number | null {
  const value = headers['retry-after'] ?? headers['Retry-After'];

  if (value === undefined || value === null) {
    return null;
  }

  const seconds = Number(value);

  if (!Number.isNaN(seconds) && seconds >= 0) {
    const ms = Math.ceil(seconds * 1000);
    return ms > 0 ? ms : null; // Treat zero/negative as "use default backoff"
  }

  const dateMs = Date.parse(value);

  if (!Number.isNaN(dateMs)) {
    const delayMs = dateMs - Date.now();
    return delayMs > 0 ? delayMs : null; // Past dates mean "use default backoff"
  }

  return null;
}

export function calculateBackoffMs(
  attempt: number,
  baseMs = 1000,
  jitterFraction = 0.2,
): number {
  const exponentialMs = baseMs * Math.pow(2, attempt);
  const jitter = exponentialMs * jitterFraction * (Math.random() * 2 - 1);
  return Math.max(0, Math.round(exponentialMs + jitter));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
