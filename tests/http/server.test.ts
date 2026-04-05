import { describe, expect, it, vi } from 'vitest';

import { waitForReviewRunsToDrain } from '../../src/http/server.js';

describe('server shutdown drain', () => {
  it('waits for queued review runs that are still actively processing', async () => {
    let status: 'queued' | 'completed' = 'queued';
    const sleep = vi.fn(async () => {
      status = 'completed';
    });

    await waitForReviewRunsToDrain(
      {
        listReviewRuns: () => [
          {
            id: 'run-1',
            deliveryId: 'delivery-1',
            repository: 'owner/repo',
            pullRequestNumber: 42,
            headSha: 'abc123',
            installationId: 7,
            phase: 'queued',
            status,
            createdAt: '2026-04-05T00:00:00.000Z',
            updatedAt: '2026-04-05T00:00:00.000Z',
          },
        ],
      },
      {
        timeoutMs: 50,
        pollIntervalMs: 1,
        sleep,
      },
    );

    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting while final publication is still in progress', async () => {
    let publishInFlight = true;
    const sleep = vi.fn(async () => {
      publishInFlight = false;
    });
    const drainOptions = {
      timeoutMs: 50,
      pollIntervalMs: 1,
      sleep,
      hasActiveWork: () => publishInFlight,
    };

    await waitForReviewRunsToDrain(
      {
        listReviewRuns: () => [
          {
            id: 'run-1',
            deliveryId: 'delivery-1',
            repository: 'owner/repo',
            pullRequestNumber: 42,
            headSha: 'abc123',
            installationId: 7,
            phase: 'reviewed',
            status: 'completed',
            createdAt: '2026-04-05T00:00:00.000Z',
            updatedAt: '2026-04-05T00:00:00.000Z',
          },
        ],
      },
      drainOptions,
    );

    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('throws when active work is still running at the drain timeout', async () => {
    const sleep = vi.fn(async () => {});
    const drainPromise = waitForReviewRunsToDrain(
      {
        listReviewRuns: () => [
          {
            id: 'run-1',
            deliveryId: 'delivery-1',
            repository: 'owner/repo',
            pullRequestNumber: 42,
            headSha: 'abc123',
            installationId: 7,
            phase: 'queued',
            status: 'queued',
            createdAt: '2026-04-05T00:00:00.000Z',
            updatedAt: '2026-04-05T00:00:00.000Z',
          },
        ],
      },
      {
        timeoutMs: 0,
        pollIntervalMs: 1,
        sleep,
      },
    );

    await expect(drainPromise).rejects.toThrow('Timed out waiting for review runs to drain');
    expect(sleep).not.toHaveBeenCalled();
  });
});
