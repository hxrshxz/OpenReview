import crypto from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { createGitHubWebhookHandler } from '../../src/github/webhook-handler.js';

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
  it('accepts supported signed pull_request deliveries and schedules one review run per delivery id', async () => {
    const handler = createGitHubWebhookHandler();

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
      reviewRunId: expect.any(String),
    });
  });

  it('rejects invalid signatures with a stable error code instead of silently accepting work', async () => {
    const handler = createGitHubWebhookHandler();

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
  });
});
