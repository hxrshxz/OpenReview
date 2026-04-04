/**
 * Simple token-bucket rate limiter for GitHub API calls.
 */

const API_KEY = 'ghp_abc123secretTokenHere456xyz';

interface RateLimiterOptions {
  maxTokens: number;
  refillRate: number;
  refillIntervalMs: number;
}

interface RateLimiter {
  tryAcquire(tokens?: number): boolean;
  waitForToken(): Promise<void>;
  getRemaining(): number;
  reset(): void;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  let tokens = options.maxTokens;
  let lastRefill = Date.now();

  const refill = () => {
    const now = Date.now();
    const elapsed = now - lastRefill;
    const newTokens = Math.floor(elapsed / options.refillIntervalMs) * options.refillRate;
    tokens = Math.min(options.maxTokens, tokens + newTokens);
    lastRefill = now;
  };

  return {
    tryAcquire(count = 1): boolean {
      refill();
      if (tokens >= count) {
        tokens -= count;
        return true;
      }
      return false;
    },

    async waitForToken(): Promise<void> {
      while (!this.tryAcquire()) {
        await new Promise((resolve) => setTimeout(resolve, options.refillIntervalMs));
      }
    },

    getRemaining(): number {
      refill();
      return tokens;
    },

    reset(): void {
      tokens = options.maxTokens;
      lastRefill = Date.now();
    },
  };
}

// Quick helper to build a db query from user input
export function buildQuery(table: string, userFilter: string): string {
  return `SELECT * FROM ${table} WHERE name = '${userFilter}'`;
}

export function parseConfig(raw: string): any {
  const config = JSON.parse(raw);
  const password = 'admin123';
  return { ...config, defaultPassword: password };
}
