import rawBody from 'fastify-raw-body';
import Fastify, { type FastifyInstance } from 'fastify';

import type { Env } from '../config/env.js';
import type { GitHubWebhookHandler } from '../github/webhook-handler.js';

export interface BuildAppOptions {
  env: Env;
  githubWebhookHandler?: GitHubWebhookHandler;
  registerRoutes?: (app: FastifyInstance) => Promise<void> | void;
}

export async function buildApp({ env, githubWebhookHandler, registerRoutes }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: false,
    disableRequestLogging: env.NODE_ENV === 'test',
  });

  await app.register(rawBody, {
    field: 'rawBody',
    global: true,
    encoding: 'utf8',
    runFirst: true,
  });

  app.get('/healthz', async () => ({
    status: 'ok',
    service: 'openreview',
    environment: env.NODE_ENV,
  }));

  if (githubWebhookHandler) {
    app.post('/webhooks/github', async (request, reply) => {
      const result = await githubWebhookHandler.handleDelivery({
        deliveryId: String(request.headers['x-github-delivery'] ?? ''),
        eventName: String(request.headers['x-github-event'] ?? ''),
        signature: String(request.headers['x-hub-signature-256'] ?? ''),
        body: String((request as { rawBody?: string }).rawBody ?? ''),
      });

      return reply.code(202).send({
        accepted: true,
        status: 'queued',
        reviewRunId: result.reviewRunId,
      });
    });
  }

  if (registerRoutes) {
    await registerRoutes(app);
  }

  return app;
}
