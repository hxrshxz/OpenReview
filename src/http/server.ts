import type { FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';

import { loadEnv, type Env } from '../config/env.js';
import { createGitHubInstallationClientFactory, type GitHubInstallationClientFactory } from '../github/app-client.js';
import {
  createGitHubPublisher,
  createGitHubPublisherClientFactory,
  type GitHubPublisher,
  type GitHubPublisherClientFactory,
} from '../github/publisher.js';
import { createGitHubWebhookHandler } from '../github/webhook-handler.js';
import { createReviewRunner, type ReviewRunner } from '../jobs/review-runner.js';
import { createLogger, type Logger } from '../observability/logger.js';
import { createReviewProviderFromEnv } from '../review/provider-factory.js';
import { createReviewEngine, type ReviewEngine } from '../review/review-engine.js';
import { createReviewStateStore, type ReviewStateStore } from '../storage/sqlite.js';
import { registerAdminDashboardRoutes } from './admin-dashboard.js';
import { buildApp } from './app.js';
import { installProcessErrorHandlers } from './process-handlers.js';
import { buildAdminOverviewSnapshot, getRuntimeReadiness, summarizeRuntimeConfig } from './runtime-inspection.js';
import { installGracefulShutdown } from './shutdown.js';

export interface BuildServerRuntimeOptions {
  readonly env?: Env;
  readonly store?: ReviewStateStore;
  readonly installationClientFactory?: GitHubInstallationClientFactory;
  readonly publisherClientFactory?: GitHubPublisherClientFactory;
  readonly reviewEngine?: ReviewEngine;
  readonly logger?: Logger;
}

export interface ServerRuntime {
  readonly env: Env;
  readonly app: FastifyInstance;
  readonly store: ReviewStateStore;
  readonly logger: Logger;
  readonly reviewEngine: ReviewEngine;
  readonly reviewRunner: ReviewRunner;
  readonly publisher: GitHubPublisher;
  hasActiveWork(): boolean;
  close(): Promise<void>;
}

export async function buildServerRuntime(options: BuildServerRuntimeOptions = {}): Promise<ServerRuntime> {
  const env = options.env ?? loadEnv();
  const store = options.store ?? createReviewStateStore({ databasePath: env.DATABASE_PATH });
  const installationClientFactory = options.installationClientFactory ?? createGitHubInstallationClientFactory({
    env: {
      GITHUB_APP_ID: env.GITHUB_APP_ID,
      GITHUB_APP_PRIVATE_KEY: env.GITHUB_APP_PRIVATE_KEY,
      GITHUB_API_BASE_URL: env.GITHUB_API_BASE_URL,
    },
  });
  const publisherClientFactory = options.publisherClientFactory ?? createGitHubPublisherClientFactory({
    env: {
      GITHUB_APP_ID: env.GITHUB_APP_ID,
      GITHUB_APP_PRIVATE_KEY: env.GITHUB_APP_PRIVATE_KEY,
      GITHUB_API_BASE_URL: env.GITHUB_API_BASE_URL,
    },
  });
  const logger = options.logger ?? createLogger();
  const reviewEngine = options.reviewEngine ?? createReviewEngine(createReviewProviderFromEnv({ env, logger }));
  const publisher = createGitHubPublisher({
    store,
    clientFactory: publisherClientFactory,
  });
  let activePublicationCount = 0;

  const withPublicationTracking = async <T>(publish: () => Promise<T>): Promise<T> => {
    activePublicationCount += 1;
    try {
      return await publish();
    } finally {
      activePublicationCount -= 1;
    }
  };

  const innerRunner = createReviewRunner({
    store,
    installationClientFactory,
    reviewEngine,
    async onRunCreated(run) {
      logger.info('review_run.started', {
        deliveryId: run.deliveryId,
        repo: run.repository,
        prNumber: run.pullRequestNumber,
          headSha: run.headSha,
          phase: run.phase,
          status: run.status,
        });
        await withPublicationTracking(() => publisher.publishReviewStarted(run.id));
      },
  });

  const reviewRunner: ReviewRunner = {
    async schedulePullRequestReview(input) {
      try {
        const result = await innerRunner.schedulePullRequestReview(input);
        await withPublicationTracking(() => publisher.publishReviewRun(result.reviewRunId));
        const storedRun = store.findReviewRun(result.reviewRunId);
        logger.info('review_run.completed', {
          deliveryId: input.deliveryId,
          repo: input.repository,
          prNumber: input.pullRequestNumber,
          headSha: input.headSha ?? storedRun?.headSha ?? 'unknown',
          triggerSource: input.triggerSource ?? 'automatic',
          ...(input.pathScope ? { pathScope: input.pathScope } : {}),
          phase: storedRun?.phase ?? 'unknown',
          status: storedRun?.status ?? 'unknown',
          outcome: storedRun?.reviewResult?.outcome ?? 'unknown',
          ...(storedRun?.reviewResult?.diagnostics?.errorCode
            ? { errorCode: storedRun.reviewResult.diagnostics.errorCode }
            : {}),
        });
        return result;
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? String(error.code) : 'REVIEW_RUNNER_FAILED';
        logger.error('review_run.failed', {
          deliveryId: input.deliveryId,
          repo: input.repository,
          prNumber: input.pullRequestNumber,
          headSha: input.headSha ?? 'unknown',
          triggerSource: input.triggerSource ?? 'automatic',
          ...(input.pathScope ? { pathScope: input.pathScope } : {}),
          errorCode: code,
          status: 'failed',
        });
        throw error;
      }
    },
  };

  const webhookHandler = createGitHubWebhookHandler({
    webhookSecret: env.GITHUB_WEBHOOK_SECRET,
    store,
    reviewRunner,
    installationClientFactory,
  });

  const app = await buildApp({
    env,
    githubWebhookHandler: webhookHandler,
    readinessCheck: () => getRuntimeReadiness(env, store),
    runtimeConfigSnapshot: () => summarizeRuntimeConfig(env),
    registerRoutes: (appInstance, adminPreHandler) => registerAdminDashboardRoutes(appInstance, {
      getOverview: () => buildAdminOverviewSnapshot(env, store),
    }, adminPreHandler),
  });

  return {
    env,
    app,
    store,
    logger,
    reviewEngine,
    reviewRunner,
    publisher,
    hasActiveWork() {
      return activePublicationCount > 0;
    },
    async close() {
      await app.close();
      if (!options.store) {
        store.close();
      }
    },
  };
}

export async function startServer(options: BuildServerRuntimeOptions = {}): Promise<ServerRuntime> {
  const runtime = await buildServerRuntime(options);
  await runtime.app.listen({
    port: runtime.env.PORT,
    host: '0.0.0.0',
  });
  return runtime;
}

export interface StartServerRuntimeOptions extends BuildServerRuntimeOptions {
  readonly installProcessHandlers?: typeof installProcessErrorHandlers;
  readonly installShutdown?: typeof installGracefulShutdown;
}

export async function startServerRuntime(options: StartServerRuntimeOptions = {}): Promise<ServerRuntime> {
  const runtime = await startServer(options);

  const cleanupProcessHandlers = (options.installProcessHandlers ?? installProcessErrorHandlers)(runtime.logger);
  const cleanupShutdown = (options.installShutdown ?? installGracefulShutdown)({
    app: runtime.app,
    logger: runtime.logger,
    closeDatabase: () => runtime.store.close(),
    drain: () => waitForReviewRunsToDrain(runtime.store, {
      hasActiveWork: () => runtime.hasActiveWork(),
    }),
  });

  // Store cleanup functions for potential use.
  void cleanupProcessHandlers;
  void cleanupShutdown;

  runtime.logger.info('server.started', {
    port: runtime.env.PORT,
    environment: runtime.env.NODE_ENV,
  });

  return runtime;
}

interface DrainWaitOptions {
  readonly timeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly hasActiveWork?: () => boolean;
}

export async function waitForReviewRunsToDrain(
  store: Pick<ReviewStateStore, 'listReviewRuns'>,
  options: DrainWaitOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const pollIntervalMs = options.pollIntervalMs ?? 1_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const hasActiveWork = options.hasActiveWork ?? (() => false);
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    const runs = store.listReviewRuns();
    const activeRuns = runs.filter(run => run.status === 'in_progress' || run.status === 'queued');
    if (activeRuns.length === 0 && !hasActiveWork()) {
      return;
    }

    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for review runs to drain');
    }

    await sleep(pollIntervalMs);
  }

  throw new Error('Timed out waiting for review runs to drain');
}

async function main(): Promise<void> {
  await startServerRuntime();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main().catch((error) => {
    const message = error instanceof Error ? error.message : 'Server failed to start';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
