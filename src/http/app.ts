import rawBody from 'fastify-raw-body';
import Fastify, { type FastifyInstance } from 'fastify';

import type { Env } from '../config/env.js';

export interface BuildAppOptions {
  env: Env;
  registerRoutes?: (app: FastifyInstance) => Promise<void> | void;
}

export async function buildApp({ env, registerRoutes }: BuildAppOptions): Promise<FastifyInstance> {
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

  if (registerRoutes) {
    await registerRoutes(app);
  }

  return app;
}
