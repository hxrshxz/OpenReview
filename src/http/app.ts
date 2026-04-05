import rawBody from 'fastify-raw-body';
import Fastify, { type FastifyInstance, type preHandlerHookHandler } from 'fastify';

import type { Env } from '../config/env.js';
import { GitHubWebhookError, type GitHubWebhookHandler } from '../github/webhook-handler.js';
import { ReviewRunnerError } from '../jobs/review-runner.js';
import { createLogger } from '../observability/logger.js';
import { requireAdminToken } from './auth.js';

export interface BuildAppOptions {
  env: Env;
  githubWebhookHandler?: GitHubWebhookHandler;
  readinessCheck?: () => Promise<unknown> | unknown;
  registerRoutes?: (app: FastifyInstance, adminPreHandler: preHandlerHookHandler) => Promise<void> | void;
  runtimeConfigSnapshot?: () => unknown;
}

export async function buildApp({ env, githubWebhookHandler, readinessCheck, registerRoutes, runtimeConfigSnapshot }: BuildAppOptions): Promise<FastifyInstance> {
  const log = createLogger();

  const app = Fastify({
    logger: false,
    bodyLimit: 1_048_576, // 1 MiB — sufficient for webhooks
    disableRequestLogging: env.NODE_ENV === 'test',
  });

  app.setErrorHandler((error: { statusCode?: number; message?: string; stack?: string }, _request, reply) => {
    const statusCode = error.statusCode ?? 500;
    const isValidation = statusCode >= 400 && statusCode < 500;

    if (!isValidation) {
      log.error('http.unhandled_error', {
        message: error.message ?? 'Unknown error',
        stack: error.stack ?? '',
        statusCode,
      });
    }

    void reply.code(isValidation ? statusCode : 500).send({
      error: isValidation ? 'Bad Request' : 'Internal Server Error',
      message: isValidation ? (error.message ?? 'Validation error') : 'An unexpected error occurred',
    });
  });

  await app.register(rawBody, {
    field: 'rawBody',
    global: true,
    encoding: 'utf8',
    runFirst: true,
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('X-Frame-Options', 'DENY');
    void reply.header('X-XSS-Protection', '0');
    void reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    return payload;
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

  const adminPreHandler = requireAdminToken(env.ADMIN_TOKEN);

  if (runtimeConfigSnapshot) {
    app.get('/configz', { preHandler: adminPreHandler }, async () => runtimeConfigSnapshot());
  }

  if (githubWebhookHandler) {
    app.post('/webhooks/github', async (request, reply) => {
      try {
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
      } catch (error) {
        const isValidation = isWebhookClientError(error);

        const statusCode = isValidation ? 400 : 500;
        return reply.code(statusCode).send({
          error: isValidation ? 'Bad Request' : 'Internal Server Error',
          message: error instanceof Error ? error.message : 'Webhook processing failed',
        });
      }
    });
  }

  if (registerRoutes) {
    await registerRoutes(app, adminPreHandler);
  }

  return app;
}

function isReadyPayload(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'status' in value && (value as { status?: unknown }).status === 'ready';
}

function isWebhookClientError(error: unknown): boolean {
  if (error instanceof GitHubWebhookError) {
    return true;
  }

  return error instanceof ReviewRunnerError && error.code !== 'GITHUB_PR_CONTEXT_FAILED';
}
