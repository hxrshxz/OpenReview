import crypto from 'node:crypto';

import {
  parsePullRequestCommand,
  parsePullRequestCommentIntent,
  type ReviewFeedbackType,
} from './command-handler.js';
import { createReviewRunner, type ReviewRunner } from '../jobs/review-runner.js';
import { createReviewStateStore, type ReviewStateStore } from '../storage/sqlite.js';
import type { Env } from '../config/env.js';
import {
  createGitHubInstallationClientFactory,
  type GitHubInstallationClientFactory,
} from './app-client.js';
import {
  buildRepoTree,
  type GitHubTreeClient,
  type TreeSummarizer,
} from '../indexing/tree-builder.js';
import { splitRepository } from './utils.js';

const SUPPORTED_PULL_REQUEST_ACTIONS = new Set([
  'opened',
  'reopened',
  'synchronize',
  'ready_for_review',
]);

export interface GitHubWebhookRequest {
  readonly deliveryId: string;
  readonly eventName: string;
  readonly signature: string;
  readonly body: string;
}

export interface AcceptedWebhookRun {
  readonly status: 'accepted';
  readonly deliveryId: string;
  readonly reviewRunId: string;
}

export interface RecordedWebhookRun {
  readonly status: 'recorded';
  readonly deliveryId: string;
}

export interface IgnoredWebhookRun {
  readonly status: 'ignored';
  readonly deliveryId: string;
}

export interface GitHubWebhookHandler {
  handleDelivery(
    input: GitHubWebhookRequest,
  ): Promise<AcceptedWebhookRun | IgnoredWebhookRun | RecordedWebhookRun>;
}

export interface CreateGitHubWebhookHandlerOptions {
  readonly webhookSecret?: string;
  readonly store?: ReviewStateStore;
  readonly reviewRunner?: ReviewRunner;
  readonly installationClientFactory?: GitHubInstallationClientFactory;
  readonly treeClient?: GitHubTreeClient;
  readonly treeSummarizer?: TreeSummarizer;
  readonly env?: Pick<
    Env,
    | 'DATABASE_PATH'
    | 'GITHUB_WEBHOOK_SECRET'
    | 'GITHUB_APP_ID'
    | 'GITHUB_APP_PRIVATE_KEY'
    | 'GITHUB_API_BASE_URL'
  >;
}

export class GitHubWebhookError extends Error {
  readonly code:
    | 'INVALID_WEBHOOK_SIGNATURE'
    | 'UNSUPPORTED_WEBHOOK_EVENT'
    | 'INVALID_WEBHOOK_PAYLOAD';

  constructor(
    code: 'INVALID_WEBHOOK_SIGNATURE' | 'UNSUPPORTED_WEBHOOK_EVENT' | 'INVALID_WEBHOOK_PAYLOAD',
    message: string,
  ) {
    super(message);
    this.name = 'GitHubWebhookError';
    this.code = code;
  }
}

interface PullRequestWebhookPayload {
  readonly action?: string;
  readonly installation?: { readonly id?: number };
  readonly number?: number;
  readonly repository?: { readonly full_name?: string };
  readonly pull_request?: {
    readonly number?: number;
    readonly head?: { readonly sha?: string };
    readonly draft?: boolean;
  };
}

interface IssueCommentWebhookPayload {
  readonly action?: string;
  readonly installation?: { readonly id?: number };
  readonly repository?: { readonly full_name?: string };
  readonly issue?: {
    readonly number?: number;
    readonly pull_request?: Record<string, unknown>;
  };
  readonly comment?: {
    readonly body?: string;
  };
}

interface ParsedFeedbackCommand {
  readonly category: ReviewFeedbackType;
  readonly reason: string;
  readonly path?: string;
  readonly line?: number;
}

export function createGitHubWebhookHandler(
  options: CreateGitHubWebhookHandlerOptions = {},
): GitHubWebhookHandler {
  const webhookSecret = options.webhookSecret ?? options.env?.GITHUB_WEBHOOK_SECRET;

  if (!webhookSecret) {
    throw new Error(
      'Webhook secret is required: provide webhookSecret or env.GITHUB_WEBHOOK_SECRET',
    );
  }

  const store =
    options.store ??
    (options.env
      ? createReviewStateStore({ databasePath: options.env.DATABASE_PATH })
      : createReviewStateStore({ databasePath: ':memory:' }));
  const installationClientFactory =
    options.installationClientFactory ??
    (options.env
      ? createGitHubInstallationClientFactory({
          env: {
            GITHUB_APP_ID: options.env.GITHUB_APP_ID,
            GITHUB_APP_PRIVATE_KEY: options.env.GITHUB_APP_PRIVATE_KEY,
            GITHUB_API_BASE_URL: options.env.GITHUB_API_BASE_URL,
          },
        })
      : null);

  const reviewRunner =
    options.reviewRunner ??
    (() => {
      if (installationClientFactory) {
        return createReviewRunner({
          store,
          installationClientFactory,
        });
      }

      return {
        async schedulePullRequestReview(input) {
          const resolvedHeadSha = input.headSha ?? `unresolved_${input.deliveryId}`;
          const runId = `run_${input.deliveryId}`;
          const existingRun = store.findReviewRunByIdentity({
            repository: input.repository,
            pullRequestNumber: input.pullRequestNumber,
            headSha: resolvedHeadSha,
          });

          if (existingRun) {
            return {
              status: 'duplicate' as const,
              reviewRunId: existingRun.id,
              ...(existingRun.reviewRequest ? { reviewRequest: existingRun.reviewRequest } : {}),
            };
          }

          const run = store.createReviewRun({
            id: runId,
            deliveryId: input.deliveryId,
            repository: input.repository,
            pullRequestNumber: input.pullRequestNumber,
            headSha: resolvedHeadSha,
            installationId: input.installationId,
            phase: 'queued',
            status: 'queued',
          });

          return {
            status: 'queued' as const,
            reviewRunId: run.id,
          };
        },
      };
    })();

  return {
    async handleDelivery(input) {
      verifySignature({ body: input.body, signature: input.signature, secret: webhookSecret });

      const payload =
        input.eventName === 'pull_request'
          ? parsePullRequestPayload(input.body)
          : input.eventName === 'issue_comment'
            ? parseIssueCommentPayload(input.body)
            : null;

      if (!payload) {
        throw new GitHubWebhookError(
          'UNSUPPORTED_WEBHOOK_EVENT',
          'Only pull_request and issue_comment webhook deliveries are supported',
        );
      }

      if (
        payload.eventAction === 'pull_request' &&
        !SUPPORTED_PULL_REQUEST_ACTIONS.has(payload.action)
      ) {
        throw new GitHubWebhookError(
          'UNSUPPORTED_WEBHOOK_EVENT',
          `Unsupported pull_request action: ${payload.action}`,
        );
      }

      if (payload.eventAction === 'pull_request' && payload.draft) {
        return {
          status: 'ignored',
          deliveryId: input.deliveryId,
        };
      }

      if (payload.eventAction === 'issue_comment' && payload.ignored) {
        return {
          status: 'ignored',
          deliveryId: input.deliveryId,
        };
      }

      if (payload.eventAction === 'issue_comment' && payload.feedback) {
        const result = store.recordFeedbackDelivery({
          deliveryId: input.deliveryId,
          eventName: input.eventName,
          action: payload.action,
          repository: payload.repository,
          pullRequestNumber: payload.pullRequestNumber,
          installationId: payload.installationId,
          category: payload.feedback.category,
          reason: payload.feedback.reason,
          ...(payload.feedback.path ? { findingPath: payload.feedback.path } : {}),
          ...(typeof payload.feedback.line === 'number'
            ? { findingLine: payload.feedback.line }
            : {}),
        });

        return {
          status: 'recorded',
          deliveryId: result.deliveryId,
        };
      }

      if (payload.eventAction === 'issue_comment' && payload.indexRequested) {
        const started = scheduleIndexBuild({
          store,
          installationClientFactory,
          treeClient: options.treeClient,
          treeSummarizer: options.treeSummarizer,
          installationId: payload.installationId,
          repository: payload.repository,
          pullRequestNumber: payload.pullRequestNumber,
        });

        return {
          status: started ? 'recorded' : 'ignored',
          deliveryId: input.deliveryId,
        };
      }

      const resolvedHeadSha =
        payload.headSha ??
        (await resolveHeadSha({
          installationClientFactory,
          installationId: payload.installationId,
          repository: payload.repository,
          pullRequestNumber: payload.pullRequestNumber,
        }));

      const createdDelivery = store.createWebhookDelivery({
        deliveryId: input.deliveryId,
        eventName: input.eventName,
        action: payload.action,
        repository: payload.repository,
        pullRequestNumber: payload.pullRequestNumber,
        headSha: resolvedHeadSha,
        installationId: payload.installationId,
      });

      if (!createdDelivery.created && createdDelivery.record.reviewRunId) {
        return {
          status: 'accepted',
          deliveryId: input.deliveryId,
          reviewRunId: createdDelivery.record.reviewRunId,
        };
      }

      try {
        const pathScope = payload.eventAction === 'issue_comment' ? payload.pathScope : undefined;
        const interactionIntent =
          payload.eventAction === 'issue_comment' ? payload.interactionIntent : undefined;
        const scheduled = await reviewRunner.schedulePullRequestReview({
          deliveryId: input.deliveryId,
          installationId: payload.installationId,
          repository: payload.repository,
          pullRequestNumber: payload.pullRequestNumber,
          headSha: resolvedHeadSha,
          ...(pathScope ? { pathScope } : {}),
          ...(interactionIntent ? { interactionIntent } : {}),
          triggerSource: payload.eventAction === 'issue_comment' ? 'command' : 'automatic',
          // Dedup Task 7: pass delivery ID as commandId for command-triggered reviews
          // so each command creates a distinct work unit
          ...(payload.eventAction === 'issue_comment' ? { commandId: input.deliveryId } : {}),
        });

        store.markWebhookDeliveryAccepted(input.deliveryId, scheduled.reviewRunId);

        return {
          status: 'accepted',
          deliveryId: input.deliveryId,
          reviewRunId: scheduled.reviewRunId,
        };
      } catch (error) {
        const errorCode =
          error instanceof Error && 'code' in error ? String(error.code) : 'REVIEW_RUNNER_FAILED';
        const errorMessage = error instanceof Error ? error.message : 'Review runner failed';
        store.markWebhookDeliveryFailed(input.deliveryId, errorCode, errorMessage);
        throw error;
      }
    },
  };
}

async function resolveHeadSha(input: {
  installationClientFactory: GitHubInstallationClientFactory | null;
  installationId: number;
  repository: string;
  pullRequestNumber: number;
}): Promise<string> {
  if (!input.installationClientFactory) {
    throw new GitHubWebhookError(
      'INVALID_WEBHOOK_PAYLOAD',
      'Unable to resolve pull request head SHA for command delivery',
    );
  }

  const client = input.installationClientFactory.createInstallationClient(input.installationId);
  return (
    await client.getPullRequest({
      repository: input.repository,
      pullRequestNumber: input.pullRequestNumber,
    })
  ).headSha;
}

function verifySignature(input: { body: string; signature: string; secret: string }): void {
  const expected = `sha256=${crypto.createHmac('sha256', input.secret).update(input.body).digest('hex')}`;
  const receivedBuffer = Buffer.from(input.signature);
  const expectedBuffer = Buffer.from(expected);

  if (
    receivedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(receivedBuffer, expectedBuffer)
  ) {
    throw new GitHubWebhookError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature did not match');
  }
}

function parsePullRequestPayload(body: string): {
  eventAction: 'pull_request';
  action: string;
  installationId: number;
  repository: string;
  pullRequestNumber: number;
  headSha: string;
  draft: boolean;
} {
  let payload: PullRequestWebhookPayload;

  try {
    payload = JSON.parse(body) as PullRequestWebhookPayload;
  } catch {
    throw new GitHubWebhookError('INVALID_WEBHOOK_PAYLOAD', 'Webhook payload was not valid JSON');
  }

  const action = payload.action;
  const installationId = payload.installation?.id;
  const repository = payload.repository?.full_name;
  const pullRequestNumber = payload.pull_request?.number ?? payload.number;
  const headSha = payload.pull_request?.head?.sha;
  const draft = payload.pull_request?.draft === true;

  if (
    typeof action !== 'string' ||
    typeof installationId !== 'number' ||
    typeof repository !== 'string' ||
    typeof pullRequestNumber !== 'number' ||
    typeof headSha !== 'string'
  ) {
    throw new GitHubWebhookError(
      'INVALID_WEBHOOK_PAYLOAD',
      'Webhook payload was missing required pull_request fields',
    );
  }

  return {
    eventAction: 'pull_request',
    action,
    installationId,
    repository,
    pullRequestNumber,
    headSha,
    draft,
  };
}

function parseIssueCommentPayload(body: string): {
  eventAction: 'issue_comment';
  action: string;
  installationId: number;
  repository: string;
  pullRequestNumber: number;
  headSha?: string;
  pathScope?: string;
  interactionIntent?: 'explain' | 'summarize' | 'security' | 'rerun' | 'suppress';
  feedback?: ParsedFeedbackCommand;
  ignored?: true;
  indexRequested?: true;
} {
  let payload: IssueCommentWebhookPayload;

  try {
    payload = JSON.parse(body) as IssueCommentWebhookPayload;
  } catch {
    throw new GitHubWebhookError('INVALID_WEBHOOK_PAYLOAD', 'Webhook payload was not valid JSON');
  }

  const action = payload.action;
  const installationId = payload.installation?.id;
  const repository = payload.repository?.full_name;
  const pullRequestNumber = payload.issue?.number;
  const isPullRequestComment = Boolean(payload.issue?.pull_request);
  const commentBody = payload.comment?.body;

  if (
    action !== 'created' ||
    typeof installationId !== 'number' ||
    typeof repository !== 'string' ||
    typeof pullRequestNumber !== 'number' ||
    !isPullRequestComment ||
    typeof commentBody !== 'string'
  ) {
    throw new GitHubWebhookError(
      'INVALID_WEBHOOK_PAYLOAD',
      'Webhook payload was missing required issue_comment fields',
    );
  }

  const trimmedBody = commentBody.trim();

  if (/^\/openreview\b/i.test(trimmedBody)) {
    const command = parsePullRequestCommand(commentBody);

    if (command.kind === 'feedback') {
      return {
        eventAction: 'issue_comment',
        action,
        installationId,
        repository,
        pullRequestNumber,
        feedback: {
          category: command.feedbackType,
          reason: command.reason,
          ...(command.path ? { path: command.path } : {}),
          ...(typeof command.line === 'number' ? { line: command.line } : {}),
        },
      };
    }

    return {
      eventAction: 'issue_comment',
      action,
      installationId,
      repository,
      pullRequestNumber,
      ...(command.kind === 'review' && command.path ? { pathScope: command.path } : {}),
      ...(command.kind === 'rerun' ? { interactionIntent: 'rerun' as const } : {}),
      ...(command.kind === 'index' ? { indexRequested: true as const } : {}),
    };
  }

  if (trimmedBody.startsWith('/')) {
    return {
      eventAction: 'issue_comment',
      action,
      installationId,
      repository,
      pullRequestNumber,
      ignored: true,
    };
  }

  const commentIntent = parsePullRequestCommentIntent(commentBody);

  if (!commentIntent) {
    return {
      eventAction: 'issue_comment',
      action,
      installationId,
      repository,
      pullRequestNumber,
      ignored: true,
    };
  }

  return {
    eventAction: 'issue_comment',
    action,
    installationId,
    repository,
    pullRequestNumber,
    interactionIntent: commentIntent.intent,
  };
}

/**
 * Schedule a background index build for the repository.
 * Acknowledges immediately — the actual tree building happens async.
 */
function scheduleIndexBuild(input: {
  readonly store: ReviewStateStore;
  readonly installationClientFactory: GitHubInstallationClientFactory | null;
  readonly treeClient?: GitHubTreeClient | undefined;
  readonly treeSummarizer?: TreeSummarizer | undefined;
  readonly installationId: number;
  readonly repository: string;
  readonly pullRequestNumber: number;
}): boolean {
  const {
    store,
    installationClientFactory,
    treeClient,
    treeSummarizer,
    installationId,
    repository,
    pullRequestNumber,
  } = input;

  if (!treeClient || !treeSummarizer || !installationClientFactory) {
    return false;
  }

  const { owner, repo } = splitRepository(repository);

  void (async () => {
    try {
      const client = installationClientFactory.createInstallationClient(installationId);
      const { headSha } = await client.getPullRequest({
        repository,
        pullRequestNumber,
      });

      store.upsertRepoIndex({
        repository,
        headSha,
        treeJson: '{}',
        nodeCount: 0,
        status: 'building',
      });

      const { tree, nodeCount } = await buildRepoTree({
        client: treeClient,
        summarizer: treeSummarizer,
        owner,
        repo,
        sha: headSha,
      });

      store.upsertRepoIndex({
        repository,
        headSha,
        treeJson: JSON.stringify(tree),
        nodeCount,
        status: 'ready',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Index build failed';
      store.updateRepoIndexStatus(repository, 'failed', message);
    }
  })();

  return true;
}
