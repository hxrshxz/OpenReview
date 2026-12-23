import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  HttpStatusError,
  calculateBackoffMs,
  parseRetryAfterMs,
  withRetry,
} from '../../src/shared/retry.js';

describe('withRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns immediately on first successful call', async () => {
    const fn = vi.fn().mockResolvedValue('ok');

    const promise = withRetry(fn, { maxRetries: 3 });
    const result = await promise;

    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries on retryable HTTP 500 and succeeds', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new HttpStatusError(500, 'Internal Server Error'))
      .mockResolvedValue('recovered');

    const onRetry = vi.fn();
    const promise = withRetry(fn, { maxRetries: 3, onRetry });

    // Advance past the backoff sleep for the first retry
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await promise;

    expect(result).toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(0, expect.any(HttpStatusError), expect.any(Number));
  });

  it.each([502, 503, 504, 429])('retries on retryable HTTP %i', async (status) => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new HttpStatusError(status, `Error ${status}`))
      .mockResolvedValue('ok');

    const promise = withRetry(fn, { maxRetries: 2 });
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await promise;

    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('throws immediately on non-retryable HTTP 401', async () => {
    const fn = vi.fn().mockRejectedValue(new HttpStatusError(401, 'Unauthorized'));

    const promise = withRetry(fn, { maxRetries: 3 });

    await expect(promise).rejects.toThrow(HttpStatusError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('throws immediately on non-retryable HTTP 403', async () => {
    const fn = vi.fn().mockRejectedValue(new HttpStatusError(403, 'Forbidden'));

    const promise = withRetry(fn, { maxRetries: 3 });

    await expect(promise).rejects.toThrow(HttpStatusError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('throws after max retries are exhausted', async () => {
    const error = new HttpStatusError(500, 'Server Error');
    const fn = vi.fn().mockImplementation(async () => {
      throw error;
    });

    const promise = withRetry(fn, { maxRetries: 2 });
    const rejection = expect(promise).rejects.toThrow('Server Error');

    // Run all pending timers to fully resolve the retry loop
    await vi.runAllTimersAsync();

    await rejection;
    // Initial attempt + 2 retries = 3 total calls
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('respects Retry-After header in seconds format', async () => {
    const onRetry = vi.fn();
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new HttpStatusError(429, 'Rate Limited', { 'retry-after': '5' }))
      .mockResolvedValue('ok');

    const promise = withRetry(fn, { maxRetries: 2, onRetry });
    await vi.advanceTimersByTimeAsync(6_000);
    const result = await promise;

    expect(result).toBe('ok');
    // The delay should be ~5000ms (5 seconds from the header)
    expect(onRetry).toHaveBeenCalledWith(0, expect.any(HttpStatusError), 5000);
  });

  it('respects Retry-After header in date format', async () => {
    const onRetry = vi.fn();
    // Set a known "now" so Date.now() is predictable
    const now = new Date('2025-01-01T00:00:00Z').getTime();
    vi.setSystemTime(now);

    const futureDate = new Date('2025-01-01T00:00:03Z').toUTCString(); // 3s in future

    const fn = vi
      .fn()
      .mockRejectedValueOnce(
        new HttpStatusError(429, 'Rate Limited', { 'retry-after': futureDate }),
      )
      .mockResolvedValue('ok');

    const promise = withRetry(fn, { maxRetries: 2, onRetry });
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await promise;

    expect(result).toBe('ok');
    // The delay should be ~3000ms (3 seconds from the date)
    expect(onRetry).toHaveBeenCalledWith(0, expect.any(HttpStatusError), 3000);
  });

  it('retries non-HTTP errors (network errors)', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValue('recovered');

    const promise = withRetry(fn, { maxRetries: 2 });
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await promise;

    expect(result).toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('exhausts retries for persistent network errors', async () => {
    const error = new Error('ECONNRESET');
    const fn = vi.fn().mockImplementation(async () => {
      throw error;
    });

    const promise = withRetry(fn, { maxRetries: 2 });
    const rejection = expect(promise).rejects.toThrow('ECONNRESET');
    await vi.runAllTimersAsync();

    await rejection;
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('calculateBackoffMs', () => {
  it('returns exponentially increasing delays', () => {
    // Mock Math.random to remove jitter for predictable testing
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // 0.5 maps to jitter=0

    expect(calculateBackoffMs(0)).toBe(1000); // 1000 * 2^0 = 1000
    expect(calculateBackoffMs(1)).toBe(2000); // 1000 * 2^1 = 2000
    expect(calculateBackoffMs(2)).toBe(4000); // 1000 * 2^2 = 4000
    expect(calculateBackoffMs(3)).toBe(8000); // 1000 * 2^3 = 8000

    vi.restoreAllMocks();
  });

  it('accepts custom base and jitter fraction', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);

    expect(calculateBackoffMs(0, 500, 0)).toBe(500);
    expect(calculateBackoffMs(1, 500, 0)).toBe(1000);

    vi.restoreAllMocks();
  });

  it('always returns non-negative values', () => {
    for (let i = 0; i < 100; i++) {
      expect(calculateBackoffMs(0)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('parseRetryAfterMs', () => {
  it('parses integer seconds', () => {
    expect(parseRetryAfterMs({ 'retry-after': '10' })).toBe(10_000);
  });

  it('parses fractional seconds', () => {
    expect(parseRetryAfterMs({ 'retry-after': '1.5' })).toBe(1500);
  });

  it('returns null for missing header', () => {
    expect(parseRetryAfterMs({})).toBeNull();
  });

  it('returns null for zero seconds', () => {
    expect(parseRetryAfterMs({ 'retry-after': '0' })).toBeNull();
  });

  it('parses Retry-After with capital header name', () => {
    expect(parseRetryAfterMs({ 'Retry-After': '3' })).toBe(3000);
  });

  it('parses a future HTTP date', () => {
    // Use fake timers for a predictable Date.now()
    vi.useFakeTimers();
    const now = new Date('2025-06-01T12:00:00Z').getTime();
    vi.setSystemTime(now);

    const futureDate = new Date('2025-06-01T12:00:05Z').toUTCString(); // 5s ahead
    expect(parseRetryAfterMs({ 'retry-after': futureDate })).toBe(5000);

    vi.useRealTimers();
  });

  it('returns null for a past date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-01T12:00:10Z').getTime());

    const pastDate = new Date('2025-06-01T12:00:00Z').toUTCString();
    expect(parseRetryAfterMs({ 'retry-after': pastDate })).toBeNull();

    vi.useRealTimers();
  });
});
