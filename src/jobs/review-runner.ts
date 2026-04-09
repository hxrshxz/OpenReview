import type {
  GitHubInstallationClient,
  GitHubInstallationClientFactory,
} from '../github/app-client.js';
import { buildGitHubReviewRequest, GitHubReviewRequestError } from '../github/review-request.js';
import type { ReviewEngine, ReviewResult, FindingObservation } from '../review/contracts.js';
import type { OsvClient } from '../security/dependency-scanner.js';
import { runReviewPipeline } from '../review/review-pipeline.js';
import type {
  ReviewRunRecord,
  ReviewStateStore,
  DiffMode,
  DiffFallbackReason,
} from '../storage/sqlite.js';

const PIPELINE_TIMEOUT_MS = 360_000;

export interface ScheduleReviewInput {
  readonly deliveryId: string;
  readonly installationId: number;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha?: string;
  readonly pathScope?: string;
  readonly triggerSource?: 'automatic' | 'command';
  readonly interactionIntent?: 'explain' | 'summarize' | 'security' | 'rerun' | 'suppress';
  /** Unique command identifier for command-triggered reviews. When set, work unit key is unique per command. */
  readonly commandId?: string;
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
  readonly osvClient?: OsvClient;
  readonly onRunCreated?: (run: ReviewRunRecord) => Promise<void> | void;
}

export class ReviewRunnerError extends Error {
  readonly code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED' | 'REPO_CONFIG_INVALID';

  constructor(
    code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED' | 'REPO_CONFIG_INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'ReviewRunnerError';
    this.code = code;
  }
}

export function createReviewRunner(options: CreateReviewRunnerOptions): ReviewRunner {
  return {
    async schedulePullRequestReview(input) {
      const client = options.installationClientFactory.createInstallationClient(
        input.installationId,
      );
      const resolvedHeadSha =
        input.headSha ??
        (
          await client.getPullRequest({
            repository: input.repository,
            pullRequestNumber: input.pullRequestNumber,
          })
        ).headSha;

      // Dedup Task 7: business-level work unit idempotency
      const workUnitKey = buildWorkUnitKey({
        repoId: input.repository,
        prNumber: input.pullRequestNumber,
        headSha: resolvedHeadSha,
        triggerSource: input.triggerSource ?? 'automatic',
        commandId: input.commandId,
      });

      const workUnitReservation = options.store.insertWorkUnit({
        repoId: input.repository,
        prNumber: input.pullRequestNumber,
        triggerSource: input.triggerSource ?? 'automatic',
        workUnitKey,
      });

      if (!workUnitReservation.created) {
        // Work unit already exists — check if completed
        const existingUnit = workUnitReservation.record;
        if (existingUnit.status === 'completed' && existingUnit.runId) {
          const existingRun = options.store.findReviewRun(existingUnit.runId);
          if (existingRun) {
            return {
              status: 'duplicate',
              reviewRunId: existingRun.id,
              ...(existingRun.reviewRequest ? { reviewRequest: existingRun.reviewRequest } : {}),
              ...(existingRun.reviewResult ? { reviewResult: existingRun.reviewResult } : {}),
            };
          }
        }
        // Work unit in progress or failed — still return duplicate to prevent double execution
        if (existingUnit.runId) {
          return {
            status: 'duplicate',
            reviewRunId: existingUnit.runId,
          };
        }
      }

      // Legacy identity-based dedupe (kept for backward compat, separate from work unit layer)
      const existingRun =
        input.triggerSource === 'command'
          ? null
          : options.store.findReviewRunByIdentity({
              repository: input.repository,
              pullRequestNumber: input.pullRequestNumber,
              headSha: resolvedHeadSha,
            });

      if (existingRun) {
        // Link the work unit to the existing run
        options.store.updateWorkUnit(workUnitKey, {
          runId: existingRun.id,
          status: 'completed',
        });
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

      // Link work unit to the newly created run
      options.store.updateWorkUnit(workUnitKey, { runId: run.id, status: 'in_progress' });

      try {
        try {
          await options.onRunCreated?.(run);
        } catch {
          /* lifecycle callback failure should not crash pipeline */
        }

        // Dedup Task 6: compute incremental review provenance
        const incrementalState = await resolveIncrementalBase(
          client,
          options.store,
          input.repository,
          input.pullRequestNumber,
          resolvedHeadSha,
        );

        const reviewRequest = await buildGitHubReviewRequest({
          client,
          installationId: input.installationId,
          repository: input.repository,
          pullRequestNumber: input.pullRequestNumber,
          expectedHeadSha: resolvedHeadSha,
          feedback: options.store.listReviewFeedback({
            repository: input.repository,
            pullRequestNumber: input.pullRequestNumber,
            limit: 5,
          }),
          store: options.store,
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
          const pipelineResult = await runReviewPipeline(
            {
              request: reviewRequest,
              rawDiff: reviewRequest.diff,
              ...(reviewRequest.files
                ? { changedFileContents: reviewRequest.files.map((f) => ({ path: f.path })) }
                : {}),
            },
            {
              reviewEngine: options.reviewEngine,
              ...(options.osvClient ? { osvClient: options.osvClient } : {}),
              timeoutMs: PIPELINE_TIMEOUT_MS,
              runId: run.id,
            },
          );

          options.store.updateReviewRunResult(run.id, {
            phase: 'reviewed',
            status: pipelineResult.result.outcome === 'failure' ? 'failed' : 'completed',
            reviewResult: pipelineResult.result,
          });

          // Dual-write: persist structured observations (Dedup Task 5)
          persistObservations(options.store, run.id, input.repository, pipelineResult.observations);

          // Dedup Task 6: persist incremental review provenance
          options.store.updateReviewRunProvenance(run.id, {
            ...(incrementalState.baseHeadSha ? { baseHeadSha: incrementalState.baseHeadSha } : {}),
            diffMode: incrementalState.diffMode,
            ...(incrementalState.fallbackReason
              ? { diffFallbackReason: incrementalState.fallbackReason }
              : {}),
            workUnitKey,
          });

          // Dedup Task 7: mark work unit completed
          options.store.updateWorkUnit(workUnitKey, {
            runId: run.id,
            status: 'completed',
          });

          return {
            status: 'queued',
            reviewRunId: run.id,
            reviewRequest,
            reviewResult: pipelineResult.result,
          };
        }

        // Dedup Task 6: persist provenance for non-engine path too
        options.store.updateReviewRunProvenance(run.id, {
          ...(incrementalState.baseHeadSha ? { baseHeadSha: incrementalState.baseHeadSha } : {}),
          diffMode: incrementalState.diffMode,
          ...(incrementalState.fallbackReason
            ? { diffFallbackReason: incrementalState.fallbackReason }
            : {}),
          workUnitKey,
        });

        // Dedup Task 7: mark work unit completed (non-engine path)
        options.store.updateWorkUnit(workUnitKey, {
          runId: run.id,
          status: 'completed',
        });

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
        // Dedup Task 7: mark work unit failed so a retry can claim it
        options.store.updateWorkUnit(workUnitKey, { status: 'failed' });
        throw failure;
      }
    },
  };
}

/**
 * Build a deterministic work-unit key for business-level idempotency.
 *
 * - Automatic triggers: `auto:<repoId>:<prNumber>:<headSha>` — same key for duplicate deliveries
 * - Command triggers: `cmd:<repoId>:<prNumber>:<headSha>:<commandId>` — unique per command
 */
export function buildWorkUnitKey(context: {
  repoId: string | number;
  prNumber: number;
  headSha: string;
  triggerSource: string;
  commandId?: string | undefined;
}): string {
  if (context.triggerSource === 'command' && context.commandId) {
    return `cmd:${context.repoId}:${context.prNumber}:${context.headSha}:${context.commandId}`;
  }
  return `auto:${context.repoId}:${context.prNumber}:${context.headSha}`;
}

/**
 * Persist structured observations from a pipeline run into tracked findings.
 * This is a dual-write — if persistence fails, log and continue.
 * Each observation is matched to an existing tracked finding by identity composite,
 * or a new tracked finding is created if none exists.
 */
function persistObservations(
  store: ReviewStateStore,
  runId: string,
  repository: string,
  observations: readonly FindingObservation[] | undefined,
): void {
  if (!observations || observations.length === 0) return;

  try {
    for (const obs of observations) {
      const composite = obs.identity?.composite ?? obs.fingerprint;
      if (!composite) continue;

      // Look up or create tracked finding
      let tracked = store.getTrackedFinding(repository, composite);
      if (tracked) {
        store.updateTrackedFinding(tracked.id, { lastSeenRunId: runId });
      } else {
        tracked = store.insertTrackedFinding({
          repoId: repository,
          identityComposite: composite,
          firstSeenRunId: runId,
          lastSeenRunId: runId,
        });
      }

      // Insert observation row
      store.insertObservation({
        trackedFindingId: tracked.id,
        runId,
        fingerprint: obs.fingerprint,
        ...(obs.identity ? { identityJson: JSON.stringify(obs.identity) } : {}),
        outcome: obs.outcome ?? 'published',
      });
    }
  } catch {
    // Observation persistence is optional — log warning and continue
    // In production this would use the logger
  }
}

/**
 * Attempt to get an incremental diff between the last-reviewed SHA and the current HEAD.
 * Returns null if incremental diff is not possible (force push, rebase, etc.)
 * or if the client does not support commit comparison.
 */
export async function getIncrementalDiff(
  client: GitHubInstallationClient,
  repository: string,
  baseSha: string,
  headSha: string,
): Promise<string | null> {
  if (!client.compareCommits) {
    return null;
  }

  try {
    const comparison = await client.compareCommits({
      repository,
      base: baseSha,
      head: headSha,
    });
    return comparison.diff ?? null;
  } catch {
    // Comparison failed (force push, rebased, etc.) — fall back to full review
    return null;
  }
}

interface IncrementalState {
  readonly baseHeadSha?: string;
  readonly diffMode: DiffMode;
  readonly fallbackReason?: DiffFallbackReason;
}

/**
 * Resolve incremental review base for a PR.
 * Looks up the last successfully reviewed head, attempts an incremental compare,
 * and falls back to full review with an explicit reason when needed.
 */
async function resolveIncrementalBase(
  client: GitHubInstallationClient,
  store: ReviewStateStore,
  repository: string,
  pullRequestNumber: number,
  currentHeadSha: string,
): Promise<IncrementalState> {
  // Look up previous successfully reviewed head SHA
  const previousHead = store.getLastReviewedHead(repository, pullRequestNumber);

  if (!previousHead) {
    return { diffMode: 'full', fallbackReason: 'no_previous_head' };
  }

  // Same head as before — still a full review (no delta)
  if (previousHead === currentHeadSha) {
    return { diffMode: 'full', fallbackReason: 'no_previous_head' };
  }

  // Check if client supports compare
  if (!client.compareCommits) {
    return {
      baseHeadSha: previousHead,
      diffMode: 'full',
      fallbackReason: 'compare_failed',
    };
  }

  // Attempt incremental compare
  try {
    const comparison = await client.compareCommits({
      repository,
      base: previousHead,
      head: currentHeadSha,
    });

    if (comparison.diff === null) {
      return {
        baseHeadSha: previousHead,
        diffMode: 'full',
        fallbackReason: 'ancestry_lost',
      };
    }

    // Ancestry intact, incremental diff available
    return {
      baseHeadSha: previousHead,
      diffMode: 'incremental',
    };
  } catch {
    // Compare failed — fall back to full review
    return {
      baseHeadSha: previousHead,
      diffMode: 'full',
      fallbackReason: 'compare_failed',
    };
  }
}

function normalizeRunnerError(error: unknown): ReviewRunnerError {
  if (error instanceof ReviewRunnerError) {
    return error;
  }

  if (error instanceof GitHubReviewRequestError) {
    return new ReviewRunnerError(error.code, error.message);
  }

  return new ReviewRunnerError(
    'GITHUB_PR_CONTEXT_FAILED',
    'Failed to build the GitHub review request',
  );
}
