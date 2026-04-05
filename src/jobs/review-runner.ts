import type { GitHubInstallationClientFactory } from '../github/app-client.js';
import { buildGitHubReviewRequest, GitHubReviewRequestError } from '../github/review-request.js';
import type { ReviewEngine, ReviewFinding, ReviewResult } from '../review/review-engine.js';
import { severityRank } from '../review/review-engine.js';
import type { SecretDetectionResult, DependencyVulnerability } from '../review/contracts.js';
import { scanDiffForSecrets } from '../security/secret-scanner.js';
import type { OsvClient } from '../security/dependency-scanner.js';
import { scanDependencies } from '../security/dependency-scanner.js';
import type { ReviewRunRecord, ReviewStateStore } from '../storage/sqlite.js';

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

      const pipelineAbort = new AbortController();
      const pipelineTimer = setTimeout(() => pipelineAbort.abort(), PIPELINE_TIMEOUT_MS);

      try {
        try { await options.onRunCreated?.(run); } catch { /* lifecycle callback failure should not crash pipeline */ }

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
          const scannerInput = {
            diff: reviewRequest.diff,
            files: reviewRequest.files,
            osvClient: options.osvClient,
          };

          // Create a timeout promise that rejects when the abort signal fires
          const timeoutPromise = new Promise<never>((_, reject) => {
            pipelineAbort.signal.addEventListener('abort', () => {
              reject(new Error('Review pipeline timed out'));
            });
          });

          // Run review + scanners with allSettled (don't fail-fast on scanner errors)
          const settledResults = await Promise.race([
            Promise.allSettled([
              options.reviewEngine.review(reviewRequest),
              Promise.resolve(scanDiffForSecrets(scannerInput.diff)),
              runDependencyScanner(scannerInput),
            ]),
            timeoutPromise,
          ]) as [PromiseSettledResult<ReviewResult>, PromiseSettledResult<SecretDetectionResult[]>, PromiseSettledResult<DependencyVulnerability[]>];

          const reviewResult = settledResults[0].status === 'fulfilled'
            ? settledResults[0].value
            : createPipelineFailureResult(settledResults[0].reason);
          const secretFindings = settledResults[1].status === 'fulfilled'
            ? settledResults[1].value
            : [];
          const depVulnerabilities = settledResults[2].status === 'fulfilled'
            ? settledResults[2].value
            : [];

          const mergedResult = mergeSecurityScannerFindings(reviewResult, secretFindings, depVulnerabilities);

          options.store.updateReviewRunResult(run.id, {
            phase: 'reviewed',
            status: mergedResult.outcome === 'failure' ? 'failed' : 'completed',
            reviewResult: mergedResult,
          });

          return {
            status: 'queued',
            reviewRunId: run.id,
            reviewRequest,
            reviewResult: mergedResult,
          };
        }

        return {
          status: 'queued',
          reviewRunId: run.id,
          reviewRequest,
        };
      } catch (error) {
        if (pipelineAbort.signal.aborted && !(error instanceof ReviewRunnerError)) {
          const timeoutFailure = new ReviewRunnerError(
            'GITHUB_PR_CONTEXT_FAILED',
            'Review pipeline timed out after 360 seconds',
          );
          options.store.failReviewRun(run.id, {
            errorCode: timeoutFailure.code,
            errorMessage: timeoutFailure.message,
          });
          throw timeoutFailure;
        }

        const failure = normalizeRunnerError(error);
        options.store.failReviewRun(run.id, {
          errorCode: failure.code,
          errorMessage: failure.message,
        });
        throw failure;
      } finally {
        clearTimeout(pipelineTimer);
      }
    },
  };
}

function createPipelineFailureResult(reason: unknown): ReviewResult {
  const message = reason instanceof Error ? reason.message : String(reason);
  return {
    outcome: 'failure',
    summary: 'OpenReview could not complete the review.',
    findings: [],
    diagnostics: {
      errorCode: 'PROVIDER_REQUEST_FAILED',
      message,
      warnings: [`Review engine failed: ${message}`],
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

// ---------------------------------------------------------------------------
// Security scanner integration
// ---------------------------------------------------------------------------

interface ScannerInput {
  readonly diff: string;
  readonly files?: readonly { readonly path: string; readonly additions?: number; readonly deletions?: number }[] | undefined;
  readonly osvClient?: OsvClient | undefined;
}

async function runDependencyScanner(input: ScannerInput): Promise<DependencyVulnerability[]> {
  if (!input.osvClient || !input.files) return [];
  try {
    return await scanDependencies({
      changedFiles: input.files.map((f) => ({ path: f.path })),
      client: input.osvClient,
    });
  } catch {
    // Dependency scanner failures should not crash the review pipeline
    return [];
  }
}

/** Convert a SecretDetectionResult into a ReviewFinding. */
function secretToFinding(secret: SecretDetectionResult): ReviewFinding {
  return {
    path: secret.path,
    line: secret.line,
    severity: secret.severity,
    title: `Secret detected: ${secret.description}`,
    body: `Detected \`${secret.ruleId}\` — ${secret.description}. Remove or rotate the exposed credential immediately.`,
    confidence: 'high',
  };
}

/** Convert a DependencyVulnerability into a ReviewFinding. */
function depVulnToFinding(vuln: DependencyVulnerability): ReviewFinding {
  const fixInfo = vuln.fixedVersion ? ` Upgrade to \`${vuln.fixedVersion}\` to fix.` : '';
  return {
    path: vuln.ecosystemFile,
    line: 1,
    severity: vuln.severity,
    title: `Vulnerable dependency: ${vuln.packageName}@${vuln.currentVersion}`,
    body: `${vuln.title} (${vuln.advisoryId}).${fixInfo}`,
    confidence: 'high',
  };
}

/**
 * Merge scanner findings into the LLM review result.
 *
 * Scanner findings are authoritative — they bypass confidence filtering.
 * If a scanner finding overlaps with an LLM finding on the same
 * file + line + category, the scanner finding wins.
 */
function mergeSecurityScannerFindings(
  reviewResult: ReviewResult,
  secretFindings: SecretDetectionResult[],
  depVulnerabilities: DependencyVulnerability[],
): ReviewResult {
  if (secretFindings.length === 0 && depVulnerabilities.length === 0) {
    return reviewResult;
  }

  const scannerFindings: ReviewFinding[] = [
    ...secretFindings.map(secretToFinding),
    ...depVulnerabilities.map(depVulnToFinding),
  ];

  // Build a set of scanner fingerprints using path:line:category-prefix
  const scannerKeys = new Set(
    scannerFindings.map((f) => {
      const category = f.title.toLowerCase().includes('secret') ? 'secret' : 'dep';
      return `${f.path}:${f.line}:${category}`;
    }),
  );

  // Only remove LLM findings that match on path:line AND are about secrets/dependencies
  const dedupedLlmFindings = reviewResult.findings.filter((f) => {
    const isSecurityRelated =
      /secret|credential|password|api.key|token|vulnerability|cve/i.test(
        f.title + ' ' + (f.body ?? ''),
      );
    if (!isSecurityRelated) return true; // Keep non-security LLM findings even on same line
    const secretKey = `${f.path}:${f.line}:secret`;
    const depKey = `${f.path}:${f.line}:dep`;
    return !scannerKeys.has(secretKey) && !scannerKeys.has(depKey);
  });

  const merged = [...scannerFindings, ...dedupedLlmFindings].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );

  const warnings = [
    ...(reviewResult.diagnostics?.warnings ?? []),
    ...(secretFindings.length > 0 ? [`Secret scanner: ${secretFindings.length} finding(s)`] : []),
    ...(depVulnerabilities.length > 0 ? [`Dependency scanner: ${depVulnerabilities.length} vulnerability(ies)`] : []),
  ];

  return {
    ...reviewResult,
    findings: merged,
    diagnostics: {
      ...reviewResult.diagnostics,
      ...(warnings.length > 0 ? { warnings } : {}),
    },
  };
}
