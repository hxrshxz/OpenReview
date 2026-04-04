import rawBody from 'fastify-raw-body';
import Fastify, { type FastifyInstance } from 'fastify';

import type { Env } from '../config/env.js';
import type { GitHubWebhookHandler } from '../github/webhook-handler.js';

export interface BuildAppOptions {
  env: Env;
  githubWebhookHandler?: GitHubWebhookHandler;
  readinessCheck?: () => Promise<unknown> | unknown;
  registerRoutes?: (app: FastifyInstance) => Promise<void> | void;
  runtimeConfigSnapshot?: () => unknown;
}

export async function buildApp({ env, githubWebhookHandler, readinessCheck, registerRoutes, runtimeConfigSnapshot }: BuildAppOptions): Promise<FastifyInstance> {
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

  if (readinessCheck) {
    app.get('/readyz', async (_request, reply) => {
      const readiness = await readinessCheck();
      const ready = isReadyPayload(readiness);
      return reply.code(ready ? 200 : 503).send(readiness);
    });
  }

  if (runtimeConfigSnapshot) {
    app.get('/configz', async () => runtimeConfigSnapshot());
  }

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
        status: result.status === 'ignored' ? 'ignored' : result.status === 'recorded' ? 'recorded' : 'queued',
        ...(result.status === 'accepted' ? { reviewRunId: result.reviewRunId } : {}),
      });
    });
  }

  if (registerRoutes) {
    await registerRoutes(app);
  }

  return app;
}

function isReadyPayload(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'status' in value && (value as { status?: unknown }).status === 'ready';
}
