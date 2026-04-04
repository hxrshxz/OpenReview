import type { GitHubInstallationClientFactory } from '../github/app-client.js';
import { buildGitHubReviewRequest, GitHubReviewRequestError } from '../github/review-request.js';
import type { ReviewEngine, ReviewResult } from '../review/review-engine.js';
import type { ReviewRunRecord, ReviewStateStore } from '../storage/sqlite.js';

export interface ScheduleReviewInput {
  readonly deliveryId: string;
  readonly installationId: number;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha?: string;
  readonly pathScope?: string;
  readonly triggerSource?: 'automatic' | 'command';
  readonly interactionIntent?: 'explain' | 'summarize' | 'security' | 'rerun' | 'suppress';
}

export interface ScheduleReviewResult {
  readonly status: 'queued' | 'duplicate';
  readonly reviewRunId: string;
  readonly reviewRequest?: Awaited<ReturnType<typeof buildGitHubReviewRequest>>;
  readonly reviewResult?: ReviewResult;
}

export interface ReviewRunner {
  schedulePullRequestReview(input: ScheduleReviewInput): Promise<ScheduleReviewResult>;
}

export interface CreateReviewRunnerOptions {
  readonly store: ReviewStateStore;
  readonly installationClientFactory: GitHubInstallationClientFactory;
  readonly reviewEngine?: ReviewEngine;
  readonly onRunCreated?: (run: ReviewRunRecord) => Promise<void> | void;
}

export class ReviewRunnerError extends Error {
  readonly code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED' | 'REPO_CONFIG_INVALID';

  constructor(code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED' | 'REPO_CONFIG_INVALID', message: string) {
    super(message);
    this.name = 'ReviewRunnerError';
    this.code = code;
  }
}

export function createReviewRunner(options: CreateReviewRunnerOptions): ReviewRunner {
  return {
    async schedulePullRequestReview(input) {
      const client = options.installationClientFactory.createInstallationClient(input.installationId);
      const resolvedHeadSha = input.headSha ?? (await client.getPullRequest({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
      })).headSha;

      const existingRun = input.triggerSource === 'command'
        ? null
        : options.store.findReviewRunByIdentity({
            repository: input.repository,
            pullRequestNumber: input.pullRequestNumber,
            headSha: resolvedHeadSha,
          });

      if (existingRun) {
        return {
          status: 'duplicate',
          reviewRunId: existingRun.id,
          ...(existingRun.reviewRequest ? { reviewRequest: existingRun.reviewRequest } : {}),
          ...(existingRun.reviewResult ? { reviewResult: existingRun.reviewResult } : {}),
        };
      }

      const run = options.store.createReviewRun({
        deliveryId: input.deliveryId,
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
        headSha: resolvedHeadSha,
        installationId: input.installationId,
        phase: 'collecting_context',
        status: 'in_progress',
      });

      try {
        await options.onRunCreated?.(run);

        const reviewRequest = await buildGitHubReviewRequest({
          client,
          repository: input.repository,
          pullRequestNumber: input.pullRequestNumber,
          expectedHeadSha: resolvedHeadSha,
          feedback: options.store.listReviewFeedback({
            repository: input.repository,
            pullRequestNumber: input.pullRequestNumber,
            limit: 5,
          }),
          ...(input.pathScope ? { pathScope: input.pathScope } : {}),
          ...(input.interactionIntent ? { interactionIntent: input.interactionIntent } : {}),
          ...(input.triggerSource ? { triggerSource: input.triggerSource } : {}),
        });

        options.store.updateReviewRunContext(run.id, {
          phase: 'queued',
          status: 'queued',
          reviewRequest,
        });

        if (options.reviewEngine) {
          const reviewResult = await options.reviewEngine.review(reviewRequest);
          options.store.updateReviewRunResult(run.id, {
            phase: 'reviewed',
            status: reviewResult.outcome === 'failure' ? 'failed' : 'completed',
            reviewResult,
          });

          return {
            status: 'queued',
            reviewRunId: run.id,
            reviewRequest,
            reviewResult,
          };
        }

        return {
          status: 'queued',
          reviewRunId: run.id,
          reviewRequest,
        };
      } catch (error) {
        const failure = normalizeRunnerError(error);
        options.store.failReviewRun(run.id, {
          errorCode: failure.code,
          errorMessage: failure.message,
        });
        throw failure;
      }
    },
  };
}

function normalizeRunnerError(error: unknown): ReviewRunnerError {
  if (error instanceof ReviewRunnerError) {
    return error;
  }

  if (error instanceof GitHubReviewRequestError) {
    return new ReviewRunnerError(error.code, error.message);
  }

  return new ReviewRunnerError('GITHUB_PR_CONTEXT_FAILED', 'Failed to build the GitHub review request');
}

export function isReviewRunTerminal(run: ReviewRunRecord): boolean {
  return run.status === 'completed' || run.status === 'failed';
}
