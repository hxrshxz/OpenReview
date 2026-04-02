import crypto from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitHubWebhookHandler } from '../../src/github/webhook-handler.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';

const secret = 'webhook-secret';
const payload = JSON.stringify({
  action: 'opened',
  installation: { id: 7 },
  number: 42,
  pull_request: {
    number: 42,
    head: { sha: 'abc123def456' },
    base: { repo: { full_name: 'octo-org/openreview-fixtures' } },
  },
  repository: { full_name: 'octo-org/openreview-fixtures' },
});

function sign(body: string): string {
  const digest = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return `sha256=${digest}`;
}

describe('github webhook handler slice contract', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('accepts supported signed pull_request deliveries and schedules one review run per delivery id', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn().mockResolvedValue({
        status: 'queued',
        reviewRunId: 'run_opened_001',
      }),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-opened-001',
        eventName: 'pull_request',
        signature: sign(payload),
        body: payload,
      }),
    ).resolves.toEqual({
      status: 'accepted',
      deliveryId: 'delivery-opened-001',
      reviewRunId: 'run_opened_001',
    });

    expect(reviewRunner.schedulePullRequestReview).toHaveBeenCalledWith({
      deliveryId: 'delivery-opened-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      triggerSource: 'automatic',
    });
    expect(store.listWebhookDeliveries()).toEqual([
      expect.objectContaining({
        deliveryId: 'delivery-opened-001',
        status: 'accepted',
        reviewRunId: 'run_opened_001',
      }),
    ]);
  });

  it('dedupes duplicate delivery ids and does not schedule a second review run', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn().mockResolvedValue({
        status: 'queued',
        reviewRunId: 'run_opened_001',
      }),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const first = await handler.handleDelivery({
      deliveryId: 'delivery-opened-001',
      eventName: 'pull_request',
      signature: sign(payload),
      body: payload,
    });
    const second = await handler.handleDelivery({
      deliveryId: 'delivery-opened-001',
      eventName: 'pull_request',
      signature: sign(payload),
      body: payload,
    });

    expect(first.reviewRunId).toBe('run_opened_001');
    expect(second).toEqual(first);
    expect(reviewRunner.schedulePullRequestReview).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid signatures with a stable error code instead of silently accepting work', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner: {
        schedulePullRequestReview: vi.fn(),
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-invalid-002',
        eventName: 'pull_request',
        signature: 'sha256=not-a-real-signature',
        body: payload,
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_WEBHOOK_SIGNATURE',
    });

    expect(store.listWebhookDeliveries()).toEqual([]);
  });
});
