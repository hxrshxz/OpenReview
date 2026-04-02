import crypto from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { createGitHubWebhookHandler } from '../../src/github/webhook-handler.js';
import { buildApp } from '../../src/http/app.js';
import { createReviewStateStore } from '../../src/storage/sqlite.js';
import { makeTestEnv } from '../support/env.js';

describe('S01 review loop integration shell', () => {
  it('serves /healthz from the Fastify app factory', async () => {
    const app = await buildApp({ env: makeTestEnv() });

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/healthz',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: 'ok',
        service: 'openreview',
        environment: 'test',
      });
    } finally {
      await app.close();
    }
  });

  it('preserves raw request bodies for future webhook verification work', async () => {
    const app = await buildApp({
      env: makeTestEnv(),
      registerRoutes(instance) {
        instance.post('/_test/raw-body', async (request) => ({
          parsedBody: request.body,
          rawBody: (request as { rawBody?: string }).rawBody,
        }));
      },
    });

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/_test/raw-body',
        headers: {
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ action: 'opened', deliveryId: '123' }),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        parsedBody: { action: 'opened', deliveryId: '123' },
        rawBody: '{"action":"opened","deliveryId":"123"}',
      });
    } finally {
      await app.close();
    }
  });

  it('accepts a signed pull_request webhook and exposes a queued review-run response', async () => {
    const env = makeTestEnv();
    const store = createReviewStateStore({ databasePath: ':memory:' });
    const body = JSON.stringify({
      action: 'opened',
      installation: { id: 7 },
      number: 42,
      pull_request: {
        number: 42,
        head: { sha: 'abc123def456' },
      },
      repository: { full_name: 'octo-org/openreview-fixtures' },
    });
    const signature = `sha256=${crypto.createHmac('sha256', env.GITHUB_WEBHOOK_SECRET).update(body).digest('hex')}`;
    const app = await buildApp({
      env,
      githubWebhookHandler: createGitHubWebhookHandler({
        webhookSecret: env.GITHUB_WEBHOOK_SECRET,
        store,
        reviewRunner: {
          async schedulePullRequestReview() {
            return {
              status: 'queued',
              reviewRunId: 'run_opened_001',
            };
          },
        },
      }),
    });

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-opened-001',
          'x-hub-signature-256': signature,
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual({
        accepted: true,
        status: 'queued',
        reviewRunId: 'run_opened_001',
      });
    } finally {
      await app.close();
      store.close();
    }
  });
});
