import { createHash } from 'node:crypto';
import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';

import type { Env } from '../config/env.js';
import type { PipelineDiagnostics, ReviewFinding } from '../review/contracts.js';
import type { PublicationBudgetPlan } from '../review/publication-budget.js';
import type { ReviewResult } from '../review/review-engine.js';
import { severityRank } from '../review/review-engine.js';
import type {
  ReviewPublicationRecord,
  ReviewRunRecord,
  ReviewStateStore,
} from '../storage/sqlite.js';
import { mapFindingToDiff } from './diff-mapper.js';
import { priorityLabel, severityBadge } from './formatting.js';
import { createInlineFindingPublisher } from './inline-publisher.js';
import { normalizePrivateKey, splitRepository } from './utils.js';

const SUMMARY_MARKER = '<!-- openreview:summary -->';
const HIDDEN_SUMMARY_BODY = SUMMARY_MARKER;
const CHECK_RUN_NAME = 'OpenReview';

export interface ReviewMeta {
  readonly sha: string;
  readonly fingerprints: readonly string[];
  readonly timestamp: string;
}

/**
 * Extract OpenReview metadata from a comment body.
 * Returns null if no metadata block is found.
 */
export function extractReviewMeta(commentBody: string): ReviewMeta | null {
  const match = /<!-- openreview:meta\n([\s\S]*?)\n-->/.exec(commentBody);
  if (!match?.[1]) return null;

  try {
    const lines = match[1].split('\n');
    const data: Record<string, string> = {};
    for (const line of lines) {
      const [key, ...valueParts] = line.split(': ');
      if (key && valueParts.length > 0) {
        data[key.trim()] = valueParts.join(': ').trim();
      }
    }

    return {
      sha: data['sha'] ?? '',
      fingerprints: data['fingerprints'] ? JSON.parse(data['fingerprints']) : [],
      timestamp: data['timestamp'] ?? '',
    };
  } catch {
    return null;
  }
}

/**
 * Build an HTML comment block with review metadata.
 */
export function buildReviewMeta(sha: string, fingerprints: string[]): string {
  return [
    '<!-- openreview:meta',
    `sha: ${sha}`,
    `fingerprints: ${JSON.stringify(fingerprints)}`,
    `timestamp: ${new Date().toISOString()}`,
    '-->',
  ].join('\n');
}

const MAX_COMMENT_BODY_LENGTH = 65_000;
const MAX_CHECK_RUN_SUMMARY_LENGTH = 10_000;

const TRANSIENT_STATUS_CODES = [500, 502, 503];
const PUBLISHER_MAX_RETRIES = 3;
const PUBLISHER_BACKOFF_DELAYS = [1000, 2000, 4000];

export interface GitHubPublisherClient {
  createCheckRun(input: {
    repository: string;
    headSha: string;
    status: 'in_progress' | 'completed';
    conclusion?: 'success' | 'neutral' | 'failure';
    output: { title: string; summary: string; text: string };
  }): Promise<{ id: string }>;
  updateCheckRun(input: {
    repository: string;
    checkRunId: string;
    status: 'in_progress' | 'completed';
    conclusion?: 'success' | 'neutral' | 'failure';
    output: { title: string; summary: string; text: string };
  }): Promise<{ id: string }>;
  listIssueComments(input: {
    repository: string;
    issueNumber: number;
  }): Promise<Array<{ id: string; body: string }>>;
  createIssueComment(input: {
    repository: string;
    issueNumber: number;
    body: string;
  }): Promise<{ id: string }>;
  updateIssueComment(input: {
    repository: string;
    commentId: string;
    body: string;
  }): Promise<{ id: string }>;
  createReviewComment?(input: {
    repository: string;
    pullRequestNumber: number;
    headSha: string;
    path: string;
    line: number;
    side: 'RIGHT';
    body: string;
  }): Promise<{ id: string }>;
  deleteReviewComment?(input: { repository: string; commentId: string }): Promise<void>;
}

export interface GitHubPublisherClientFactory {
  createInstallationClient(installationId: number): GitHubPublisherClient;
}

export interface CreateGitHubPublisherClientFactoryOptions {
  readonly env: Pick<Env, 'GITHUB_APP_ID' | 'GITHUB_APP_PRIVATE_KEY' | 'GITHUB_API_BASE_URL'>;
}

export interface GitHubPublisher {
  publishReviewStarted(reviewRunId: string): Promise<ReviewPublicationRecord>;
  publishReviewRun(
    reviewRunId: string,
    pipelineContext?: PublishPipelineContext,
  ): Promise<ReviewPublicationRecord>;
}

/** Optional pipeline-internal context passed to the publisher for overflow summaries. */
export interface PublishPipelineContext {
  readonly budgetPlan?: PublicationBudgetPlan;
  readonly pipelineDiagnostics?: PipelineDiagnostics;
}

export interface CreateGitHubPublisherOptions {
  readonly store: ReviewStateStore;
  readonly clientFactory: GitHubPublisherClientFactory;
}

export function createGitHubPublisherClientFactory(
  options: CreateGitHubPublisherClientFactoryOptions,
): GitHubPublisherClientFactory {
  return {
    createInstallationClient(installationId) {
      const octokit = new Octokit({
        baseUrl: options.env.GITHUB_API_BASE_URL,
        authStrategy: createAppAuth,
        auth: {
          appId: options.env.GITHUB_APP_ID,
          privateKey: normalizePrivateKey(options.env.GITHUB_APP_PRIVATE_KEY),
          installationId,
        },
      });

      return new OctokitPublisherClient(octokit);
    },
  };
}

export function createGitHubPublisher(options: CreateGitHubPublisherOptions): GitHubPublisher {
  return {
    async publishReviewStarted(reviewRunId) {
      const run = requireRun(options.store, reviewRunId);
      const client = options.clientFactory.createInstallationClient(run.installationId);
      const priorPublication = options.store.findLatestPublicationForPullRequest({
        repository: run.repository,
        pullRequestNumber: run.pullRequestNumber,
      });
      const output = createInProgressOutput(run);

      let checkRunId: string;

      if (priorPublication?.checkRunId) {
        try {
          checkRunId = (
            await client.updateCheckRun({
              repository: run.repository,
              checkRunId: priorPublication.checkRunId,
              status: 'in_progress',
              output,
            })
          ).id;
        } catch (updateError: unknown) {
          const status = (updateError as any)?.status ?? (updateError as any)?.response?.status;
          if (status === 422) {
            checkRunId = (
              await client.createCheckRun({
                repository: run.repository,
                headSha: run.headSha,
                status: 'in_progress',
                output,
              })
            ).id;
          } else {
            throw updateError;
          }
        }
      } else {
        checkRunId = (
          await client.createCheckRun({
            repository: run.repository,
            headSha: run.headSha,
            status: 'in_progress',
            output,
          })
        ).id;
      }

      return options.store.upsertReviewPublication({
        reviewRunId,
        checkRunId,
        ...(priorPublication?.summaryCommentId
          ? { summaryCommentId: priorPublication.summaryCommentId }
          : {}),
      });
    },

    async publishReviewRun(reviewRunId, pipelineContext) {
      const run = requireRun(options.store, reviewRunId);
      const result = run.reviewResult ?? createMissingResultFallback(run);
      const client = options.clientFactory.createInstallationClient(run.installationId);
      const currentPublication = options.store.findReviewPublication(reviewRunId);
      const priorPublication = options.store.findLatestPublicationForPullRequest({
        repository: run.repository,
        pullRequestNumber: run.pullRequestNumber,
        excludeReviewRunId: reviewRunId,
      });
      const publicationSource = currentPublication ?? priorPublication;
      if (
        priorPublication &&
        priorPublication.reviewRunId !== reviewRunId &&
        priorPublication.inlineCommentIds &&
        priorPublication.inlineCommentIds.length > 0 &&
        client.deleteReviewComment
      ) {
        for (const commentId of priorPublication.inlineCommentIds) {
          try {
            await client.deleteReviewComment({
              repository: run.repository,
              commentId,
            });
          } catch {
            // Comment already deleted or PR closed — ignore
          }
        }

        options.store.markPublicationSuperseded(priorPublication.reviewRunId, reviewRunId);
      }

      const inlinePublisherClient = client.createReviewComment
        ? { createReviewComment: client.createReviewComment.bind(client) }
        : null;
      const maxComments = run.reviewRequest?.reviewPolicy?.limits?.maxComments;
      const inlinePublication =
        run.reviewRequest && inlinePublisherClient && result.findings.length > 0
          ? await createInlineFindingPublisher({ client: inlinePublisherClient }).publish({
              repository: run.repository,
              pullRequestNumber: run.pullRequestNumber,
              headSha: run.headSha,
              reviewRequest: run.reviewRequest,
              reviewResult: result,
              ...(maxComments ? { maxComments } : {}),
              ...(pipelineContext?.budgetPlan ? { budgetPlan: pipelineContext.budgetPlan } : {}),
            })
          : null;
      const publicationState = determinePublicationState(
        result,
        inlinePublication?.status === 'partial',
      );
      const output = createCompletedOutput(
        result,
        publicationState.status,
        inlinePublication?.diagnostics?.message,
        pipelineContext,
      );
      const summaryBody = createSummaryComment(
        run,
        result,
        publicationState.status,
        inlinePublication?.diagnostics?.message,
        pipelineContext,
      );

      let checkRunId: string;

      if (publicationSource?.checkRunId) {
        try {
          checkRunId = (
            await client.updateCheckRun({
              repository: run.repository,
              checkRunId: publicationSource.checkRunId,
              status: 'completed',
              conclusion: publicationState.conclusion,
              output,
            })
          ).id;
        } catch (updateError: unknown) {
          const status = (updateError as any)?.status ?? (updateError as any)?.response?.status;
          if (status === 422) {
            checkRunId = (
              await client.createCheckRun({
                repository: run.repository,
                headSha: run.headSha,
                status: 'completed',
                conclusion: publicationState.conclusion,
                output,
              })
            ).id;
          } else {
            throw updateError;
          }
        }
      } else {
        checkRunId = (
          await client.createCheckRun({
            repository: run.repository,
            headSha: run.headSha,
            status: 'completed',
            conclusion: publicationState.conclusion,
            output,
          })
        ).id;
      }

      // Skip the PR comment entirely when there are zero findings and the review succeeded cleanly.
      // The check run (green checkmark) is still posted above to prove the review ran.
      // Do NOT skip for degraded/partial/failure outcomes — users need to know about issues.
      const hasFindings = result.findings.length > 0;
      const isCleanSuccess = !hasFindings && publicationState.status === 'success';

      const summaryCommentId = isCleanSuccess
        ? await hideStickyComment(client, run, publicationSource?.summaryCommentId)
        : publicationSource?.summaryCommentId
          ? (
              await client.updateIssueComment({
                repository: run.repository,
                commentId: publicationSource.summaryCommentId,
                body: summaryBody,
              })
            ).id
          : await upsertStickyComment(client, run, summaryBody);

      // Persist exemplar records for published findings (Task 8)
      persistPublicationExemplars(options.store, run, result);
      persistPublicationProjections(options.store, run, result, inlinePublication, pipelineContext);

      return options.store.upsertReviewPublication({
        reviewRunId,
        checkRunId,
        ...(summaryCommentId ? { summaryCommentId } : {}),
        ...(inlinePublication
          ? {
              inlineCommentIds: inlinePublication.inlineComments.map(
                (comment) => comment.commentId,
              ),
            }
          : {}),
        ...(inlinePublication?.diagnostics?.errorCode
          ? { inlineErrorCode: inlinePublication.diagnostics.errorCode }
          : {}),
      });
    },
  };
}

class OctokitPublisherClient implements GitHubPublisherClient {
  constructor(private readonly octokit: Octokit) {}

  async createCheckRun(input: {
    repository: string;
    headSha: string;
    status: 'in_progress' | 'completed';
    conclusion?: 'success' | 'neutral' | 'failure';
    output: { title: string; summary: string; text: string };
  }): Promise<{ id: string }> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await withPublisherRetry(() =>
      this.octokit.rest.checks.create({
        owner,
        repo,
        name: CHECK_RUN_NAME,
        head_sha: input.headSha,
        status: input.status,
        ...(input.conclusion ? { conclusion: input.conclusion } : {}),
        output: input.output,
      }),
    );

    return { id: String(response.data.id) };
  }

  async updateCheckRun(input: {
    repository: string;
    checkRunId: string;
    status: 'in_progress' | 'completed';
    conclusion?: 'success' | 'neutral' | 'failure';
    output: { title: string; summary: string; text: string };
  }): Promise<{ id: string }> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await withPublisherRetry(() =>
      this.octokit.rest.checks.update({
        owner,
        repo,
        check_run_id: Number(input.checkRunId),
        status: input.status,
        ...(input.conclusion ? { conclusion: input.conclusion } : {}),
        output: input.output,
      }),
    );

    return { id: String(response.data.id) };
  }

  async listIssueComments(input: {
    repository: string;
    issueNumber: number;
  }): Promise<Array<{ id: string; body: string }>> {
    const { owner, repo } = splitRepository(input.repository);
    const comments = await withPublisherRetry(() =>
      this.octokit.paginate(this.octokit.rest.issues.listComments, {
        owner,
        repo,
        issue_number: input.issueNumber,
        per_page: 100,
      }),
    );

    return comments.map((comment: { id: number; body?: string | null }) => ({
      id: String(comment.id),
      body: comment.body ?? '',
    }));
  }

  async createIssueComment(input: {
    repository: string;
    issueNumber: number;
    body: string;
  }): Promise<{ id: string }> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await withPublisherRetry(() =>
      this.octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: input.issueNumber,
        body: input.body,
      }),
    );

    return { id: String(response.data.id) };
  }

  async updateIssueComment(input: {
    repository: string;
    commentId: string;
    body: string;
  }): Promise<{ id: string }> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await withPublisherRetry(() =>
      this.octokit.rest.issues.updateComment({
        owner,
        repo,
        comment_id: Number(input.commentId),
        body: input.body,
      }),
    );

    return { id: String(response.data.id) };
  }

  async createReviewComment(input: {
    repository: string;
    pullRequestNumber: number;
    headSha: string;
    path: string;
    line: number;
    side: 'RIGHT';
    body: string;
  }): Promise<{ id: string }> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await withPublisherRetry(() =>
      this.octokit.rest.pulls.createReviewComment({
        owner,
        repo,
        pull_number: input.pullRequestNumber,
        commit_id: input.headSha,
        path: input.path,
        line: input.line,
        side: input.side,
        body: input.body,
      }),
    );

    return { id: String(response.data.id) };
  }

  async deleteReviewComment(input: { repository: string; commentId: string }): Promise<void> {
    const { owner, repo } = splitRepository(input.repository);
    await withPublisherRetry(() =>
      this.octokit.rest.pulls.deleteReviewComment({
        owner,
        repo,
        comment_id: Number(input.commentId),
      }),
    );
  }
}

export function truncateToLimit(body: string, limit: number): string {
  if (body.length <= limit) {
    return body;
  }

  const truncationNote =
    "\n\n---\n\n> **Note:** Review output was truncated due to GitHub's comment size limit. See the check run for full details.\n";

  const searchRegion = body.slice(0, limit - truncationNote.length);
  const lastSeparator = searchRegion.lastIndexOf('---');

  if (lastSeparator > 0) {
    return body.slice(0, lastSeparator) + truncationNote;
  }

  return body.slice(0, limit - 200) + truncationNote;
}

function requireRun(store: ReviewStateStore, reviewRunId: string): ReviewRunRecord {
  const run = store.findReviewRun(reviewRunId);

  if (!run) {
    throw new Error(`Review run not found: ${reviewRunId}`);
  }

  return run;
}

async function upsertStickyComment(
  client: GitHubPublisherClient,
  run: ReviewRunRecord,
  body: string,
): Promise<string> {
  const existing = await findStickyComment(client, run);

  if (existing) {
    return (
      await client.updateIssueComment({
        repository: run.repository,
        commentId: existing.id,
        body,
      })
    ).id;
  }

  return (
    await client.createIssueComment({
      repository: run.repository,
      issueNumber: run.pullRequestNumber,
      body,
    })
  ).id;
}

async function hideStickyComment(
  client: GitHubPublisherClient,
  run: ReviewRunRecord,
  summaryCommentId?: string,
): Promise<string | undefined> {
  const commentId = summaryCommentId ?? (await findStickyComment(client, run))?.id;

  if (!commentId) {
    return undefined;
  }

  return (
    await client.updateIssueComment({
      repository: run.repository,
      commentId,
      body: HIDDEN_SUMMARY_BODY,
    })
  ).id;
}

async function findStickyComment(
  client: GitHubPublisherClient,
  run: ReviewRunRecord,
): Promise<{ id: string; body: string } | undefined> {
  return (
    await client.listIssueComments({
      repository: run.repository,
      issueNumber: run.pullRequestNumber,
    })
  ).find((comment) => comment.body.includes(SUMMARY_MARKER));
}

function sanitizeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
}

function createInProgressOutput(run: ReviewRunRecord): {
  title: string;
  summary: string;
  text: string;
} {
  return {
    title: 'OpenReview — Analyzing...',
    summary: 'Review is in progress — collecting context and generating feedback.',
    text: `Repository: ${run.repository}\nPull Request: #${run.pullRequestNumber}\nHead SHA: ${run.headSha}`,
  };
}

function createCompletedOutput(
  result: ReviewResult,
  status: 'success' | 'partial' | 'failed',
  inlineDiagnosticsMessage?: string,
  pipelineContext?: PublishPipelineContext,
): { title: string; summary: string; text: string } {
  const titles: Record<string, string> = {
    success: 'OpenReview — Review Complete',
    partial: 'OpenReview — Completed with Warnings',
    failed: 'OpenReview — Review Failed',
  };

  return {
    title: titles[status] ?? 'OpenReview',
    summary: createCheckRunSummary(result, pipelineContext),
    text: truncateToLimit(
      renderFindingsAndDiagnostics(result, inlineDiagnosticsMessage, pipelineContext),
      MAX_COMMENT_BODY_LENGTH,
    ),
  };
}

function createCheckRunSummary(
  result: ReviewResult,
  pipelineContext?: PublishPipelineContext,
): string {
  const sections = [result.summary];

  if (result.findings.length === 0) {
    return truncateSummarySections(sections);
  }

  // When a budget plan is present, show a descriptive header
  const budgetPlan = pipelineContext?.budgetPlan;
  if (budgetPlan && budgetPlan.overflow.length > 0) {
    const totalFound = budgetPlan.selected.length + budgetPlan.overflow.length;
    sections.push(
      '',
      `OpenReview found ${totalFound} issues. Showing top ${budgetPlan.selected.length} by severity/confidence. See overflow for ${budgetPlan.overflow.length} more.`,
    );
  }

  const baseSections = [...sections, '', 'Findings:'];
  const findingLines: string[] = [];

  const sortedFindings = [...result.findings].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );

  for (const finding of sortedFindings) {
    const findingLine = `- [${finding.severity.toUpperCase()}] ${finding.path}:${finding.line} ${finding.title}`;
    const nextSections = [...baseSections, ...findingLines, findingLine];

    if (nextSections.join('\n').length > MAX_CHECK_RUN_SUMMARY_LENGTH) {
      break;
    }

    findingLines.push(findingLine);
  }

  let omittedFindings = sortedFindings.length - findingLines.length;
  while (omittedFindings > 0 && findingLines.length > 0) {
    const candidateSections = [
      ...baseSections,
      ...findingLines,
      '',
      createOmittedFindingsSummary(omittedFindings),
    ];

    if (candidateSections.join('\n').length <= MAX_CHECK_RUN_SUMMARY_LENGTH) {
      break;
    }

    findingLines.pop();
    omittedFindings += 1;
  }

  const finalSections = [...baseSections, ...findingLines];
  if (omittedFindings > 0) {
    finalSections.push('', createOmittedFindingsSummary(omittedFindings));
  }

  return truncateSummarySections(finalSections);
}

function createOmittedFindingsSummary(omittedFindings: number): string {
  return `... plus ${omittedFindings} more finding${omittedFindings === 1 ? '' : 's'} omitted from the summary.`;
}

function truncateSummarySections(sections: string[]): string {
  const summary = sections.join('\n');

  if (summary.length <= MAX_CHECK_RUN_SUMMARY_LENGTH) {
    return summary;
  }

  return `${summary.slice(0, MAX_CHECK_RUN_SUMMARY_LENGTH - 24)}\n\n... summary truncated.`;
}

function createSummaryComment(
  run: ReviewRunRecord,
  result: ReviewResult,
  status: 'success' | 'partial' | 'failed',
  inlineDiagnosticsMessage?: string,
  pipelineContext?: PublishPipelineContext,
): string {
  const alertTypes: Record<string, string> = {
    success: 'NOTE',
    partial: 'WARNING',
    failed: 'CAUTION',
  };
  const statusMessages: Record<string, string> = {
    success: 'Review completed successfully',
    partial: 'Review completed with warnings',
    failed: 'Review could not complete',
  };

  const sections = [
    SUMMARY_MARKER,
    '## Summary by OpenReview',
    '',
    `> [!${alertTypes[status]}]`,
    `> ${statusMessages[status]}`,
    '',
    result.summary,
    '',
    renderPriorityOverview(result),
  ];

  const optionalSections = renderOptionalSummarySections(result);
  if (optionalSections) {
    sections.push('', '---', '', optionalSections);
  }

  const findingsSection = renderFindingsSection(result);
  sections.push('', '---', '', findingsSection);

  // ── Overflow summary ─────────────────────────
  const budgetPlan = pipelineContext?.budgetPlan;
  if (budgetPlan && budgetPlan.overflow.length > 0) {
    const totalFound = budgetPlan.selected.length + budgetPlan.overflow.length;
    sections.push(
      '',
      '---',
      '',
      '### Overflow',
      '',
      `OpenReview found ${totalFound} issues. Showing top ${budgetPlan.selected.length} by severity/confidence. See overflow for ${budgetPlan.overflow.length} more.`,
      '',
      budgetPlan.overflowSummary,
    );
  }

  const diagnosticsSection = renderDiagnosticsSection(result, inlineDiagnosticsMessage, run);
  if (diagnosticsSection) {
    sections.push('', diagnosticsSection);
  }

  sections.push(
    '',
    '---',
    '',
    '<sub>Powered by <b>OpenReview</b> — automated AI code review</sub>',
  );

  const fingerprints = result.findings.map((f) => `${f.path}:${f.line}:${f.title}`);
  sections.push('', buildReviewMeta(run.headSha, fingerprints));

  return truncateToLimit(sections.join('\n'), MAX_COMMENT_BODY_LENGTH);
}

function renderFindingsSection(result: ReviewResult): string {
  if (result.findings.length === 0) {
    return '### Findings\n\nNo actionable findings were reported.';
  }

  const sorted = [...result.findings].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );

  const blocks = sorted.map((finding) => {
    const lines = [
      `${severityBadge(finding.severity)} **${priorityLabel(finding.severity)}** · \`${finding.path}:${finding.line}\` — **${finding.title.replace(/\*/g, '\\*')}**`,
      finding.body,
    ];
    if (finding.suggestion) {
      lines.push(`**Suggested fix:** ${finding.suggestion}`);
    }
    const securityParts = [finding.owaspCategory, finding.cweId].filter(Boolean);
    if (securityParts.length > 0) {
      lines.push(securityParts.map((p) => `\`${p}\``).join(' · '));
    }
    return lines.join('\n');
  });

  return ['### Findings', '', blocks.join('\n\n---\n\n')].join('\n');
}

function renderPriorityOverview(result: ReviewResult): string {
  if (result.findings.length === 0) return '**Findings:** No actionable issues found.';
  const severities = ['critical', 'high', 'medium', 'low', 'nit'] as const;
  const counts = severities
    .map((severity) => ({
      severity,
      count: result.findings.filter((finding) => finding.severity === severity).length,
    }))
    .filter(({ count }) => count > 0)
    .map(({ severity, count }) => `${count} ${severity}`);
  return `**Findings:** ${counts.join(' · ')}`;
}

function renderOptionalSummarySections(result: ReviewResult): string {
  const lines: string[] = [];

  if (result.walkthroughSummary) {
    lines.push('### Walkthrough', '', result.walkthroughSummary);
  }

  if (result.riskSummary) {
    if (lines.length > 0) {
      lines.push('');
    }
    lines.push('### Risk Assessment', '', result.riskSummary);
  }

  if (result.prComplexity) {
    if (lines.length > 0) {
      lines.push('');
    }
    lines.push(
      '### PR Complexity',
      '',
      '| Metric | Value |',
      '|--------|-------|',
      `| Files changed | **${result.prComplexity.fileCount}** |`,
      `| Lines | **+${result.prComplexity.totalAdditions}** / **-${result.prComplexity.totalDeletions}** |`,
      `| Concerns | **${result.prComplexity.concernCount}** |`,
      '',
      `> ${result.prComplexity.verdict.split('\n').join('\n> ')}`,
    );
  }

  return lines.join('\n');
}

function renderDiagnosticsSection(
  result: ReviewResult,
  inlineDiagnosticsMessage?: string,
  run?: ReviewRunRecord,
): string {
  const diagnostics = result.diagnostics;

  if (!diagnostics && !inlineDiagnosticsMessage && !run) {
    return '';
  }

  const rows: string[] = [];

  if (run) {
    rows.push(`| Run | \`${run.id}\` |`);
    rows.push(`| Head SHA | \`${run.headSha}\` |`);
  }

  if (diagnostics?.provider) {
    rows.push(`| Provider | \`${diagnostics.provider}\` |`);
  }

  if (diagnostics?.model) {
    rows.push(`| Model | \`${diagnostics.model}\` |`);
  }

  if (typeof diagnostics?.latencyMs === 'number') {
    rows.push(`| Latency | \`${diagnostics.latencyMs}ms\` |`);
  }

  if (diagnostics?.errorCode) {
    rows.push(`| Error | \`${diagnostics.errorCode}\` |`);
  }

  if (diagnostics?.message) {
    rows.push(`| Message | ${sanitizeTableCell(diagnostics.message)} |`);
  }

  if (diagnostics?.warnings && diagnostics.warnings.length > 0) {
    rows.push(`| Warnings | ${sanitizeTableCell(diagnostics.warnings.join('; '))} |`);
  }

  if (inlineDiagnosticsMessage) {
    rows.push(`| Inline | ${sanitizeTableCell(inlineDiagnosticsMessage)} |`);
  }

  if (rows.length === 0) {
    return '';
  }

  return [
    '<details>',
    '<summary>Diagnostics</summary>',
    '',
    '| Key | Value |',
    '|-----|-------|',
    ...rows,
    '',
    '</details>',
  ].join('\n');
}

function renderFindingsAndDiagnostics(
  result: ReviewResult,
  inlineDiagnosticsMessage?: string,
  pipelineContext?: PublishPipelineContext,
): string {
  const parts = [renderFindingsSection(result)];

  // Include overflow diagnostics in check run output
  const budgetPlan = pipelineContext?.budgetPlan;
  if (budgetPlan && budgetPlan.overflow.length > 0) {
    parts.push('', '### Overflow', '', budgetPlan.overflowSummary);
  }

  const diag = renderDiagnosticsSection(result, inlineDiagnosticsMessage);
  if (diag) {
    parts.push('', diag);
  }
  return parts.join('\n');
}

function determinePublicationState(
  result: ReviewResult,
  hasInlineDegradation = false,
): {
  status: 'success' | 'partial' | 'failed';
  conclusion: 'success' | 'neutral' | 'failure';
} {
  if (result.outcome === 'failure') {
    return {
      status: 'failed',
      conclusion: 'failure',
    };
  }

  if (
    hasInlineDegradation ||
    result.diagnostics?.errorCode ||
    (result.diagnostics?.warnings?.length ?? 0) > 0
  ) {
    return {
      status: 'partial',
      conclusion: 'neutral',
    };
  }

  return {
    status: 'success',
    conclusion: 'success',
  };
}

function createMissingResultFallback(run: ReviewRunRecord): ReviewResult {
  return {
    outcome: 'failure',
    summary: 'OpenReview did not persist a review result for this run.',
    findings: [],
    diagnostics: {
      errorCode: 'PROVIDER_REQUEST_FAILED',
      message: `Missing persisted review result for run ${run.id}`,
    },
  };
}

function isTransientOctokitError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' && TRANSIENT_STATUS_CODES.includes(status);
  }
  return false;
}

async function withPublisherRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < PUBLISHER_MAX_RETRIES; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (!isTransientOctokitError(error)) {
        throw error;
      }

      if (attempt < PUBLISHER_MAX_RETRIES - 1) {
        await new Promise((resolve) => setTimeout(resolve, PUBLISHER_BACKOFF_DELAYS[attempt]));
      }
    }
  }

  throw lastError;
}

// ---------------------------------------------------------------------------
// Exemplar persistence from publication outcomes (Task 8)
// ---------------------------------------------------------------------------

/**
 * Compute a short hash of a finding's body for exemplar dedup.
 */
function hashFindingBody(body: string): string {
  return createHash('sha256').update(body).digest('hex').slice(0, 16);
}

/**
 * Generate a fingerprint for a finding based on path + severity + title.
 * This matches the legacy fingerprint format used by findingFingerprint.ts.
 */
function computeFindingFingerprint(finding: ReviewFinding): string {
  const normalized = [
    finding.path.toLowerCase(),
    finding.severity,
    finding.title.toLowerCase().replace(/\s+/g, ' ').trim(),
  ].join('::');
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

/**
 * Persist exemplar records for all published findings.
 * Called after successful publication. Idempotent by fingerprint + run_id.
 */
function persistPublicationExemplars(
  store: ReviewStateStore,
  run: ReviewRunRecord,
  result: ReviewResult,
): void {
  if (result.findings.length === 0) return;

  for (const finding of result.findings) {
    const fingerprint = computeFindingFingerprint(finding);

    try {
      store.upsertExemplar({
        repoId: run.repository,
        findingFingerprint: fingerprint,
        reviewRunId: run.id,
        outcome: 'published',
        severity: finding.severity,
        category: finding.title,
        title: finding.title,
        path: finding.path,
        line: finding.line,
        bodyHash: hashFindingBody(finding.body),
      });
    } catch {
      // Exemplar persistence is non-critical — don't break publication
    }
  }
}

function persistPublicationProjections(
  store: ReviewStateStore,
  run: ReviewRunRecord,
  result: ReviewResult,
  inlinePublication: {
    inlineComments: Array<{ commentId: string; path: string; line: number }>;
    failedComments: Array<{ path: string; line: number; title: string; error: string }>;
  } | null,
  pipelineContext?: PublishPipelineContext,
): void {
  if (!run.reviewRequest || !inlinePublication || inlinePublication.inlineComments.length === 0) {
    return;
  }

  const observations = store.getObservationsByRun(run.id);
  if (observations.length === 0) {
    return;
  }

  const trackedFindingIdsByFingerprint = new Map<string, string[]>();
  for (const observation of observations) {
    if (!observation.fingerprint) {
      continue;
    }

    const trackedFindingIds = trackedFindingIdsByFingerprint.get(observation.fingerprint) ?? [];
    trackedFindingIds.push(observation.trackedFindingId);
    trackedFindingIdsByFingerprint.set(observation.fingerprint, trackedFindingIds);
  }

  const matchedInlineComments = matchInlineCommentsToFindings(
    run.reviewRequest,
    result,
    inlinePublication,
    pipelineContext,
  );

  for (const matchedComment of matchedInlineComments) {
    const trackedFindingId = trackedFindingIdsByFingerprint
      .get(matchedComment.fingerprint)
      ?.shift();
    if (!trackedFindingId) {
      continue;
    }

    try {
      const activeProjection = store.getActiveProjection(trackedFindingId);
      if (activeProjection) {
        if (
          activeProjection.reviewRunId === run.id &&
          activeProjection.commentId === matchedComment.commentId &&
          activeProjection.commentType === 'inline'
        ) {
          continue;
        }

        store.supersedeProjection(activeProjection.id);
      }

      store.insertProjection({
        trackedFindingId,
        reviewRunId: run.id,
        commentId: matchedComment.commentId,
        commentType: 'inline',
        projectionKey: `inline:${matchedComment.fingerprint}:${matchedComment.commentId}`,
      });
    } catch {
      // Projection persistence is non-critical — don't break publication
    }
  }
}

function matchInlineCommentsToFindings(
  reviewRequest: NonNullable<ReviewRunRecord['reviewRequest']>,
  result: ReviewResult,
  inlinePublication: {
    inlineComments: Array<{ commentId: string; path: string; line: number }>;
    failedComments: Array<{ path: string; line: number; title: string; error: string }>;
  },
  pipelineContext?: PublishPipelineContext,
): Array<{ commentId: string; fingerprint: string }> {
  const failedCommentKeys = new Set(
    inlinePublication.failedComments.map((comment) =>
      createInlineCommentMatchKey(comment.path, comment.line, comment.title),
    ),
  );
  const publishedFindings = selectPublishedInlineFindings(
    result,
    reviewRequest,
    pipelineContext,
  ).filter(
    ({ finding, mappedLine }) =>
      !failedCommentKeys.has(createInlineCommentMatchKey(finding.path, mappedLine, finding.title)),
  );

  return publishedFindings
    .slice(0, inlinePublication.inlineComments.length)
    .map(({ finding }, index) => ({
      commentId: inlinePublication.inlineComments[index]!.commentId,
      fingerprint: computeFindingFingerprint(finding),
    }));
}

function selectPublishedInlineFindings(
  result: ReviewResult,
  reviewRequest: NonNullable<ReviewRunRecord['reviewRequest']>,
  pipelineContext?: PublishPipelineContext,
): Array<{ finding: ReviewFinding; mappedLine: number }> {
  const findingsSource = pipelineContext?.budgetPlan
    ? pipelineContext.budgetPlan.selected
    : result.findings;
  const sortedFindings = [...findingsSource].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );
  const maxComments = reviewRequest.reviewPolicy?.limits?.maxComments;
  const budgetedFindings = maxComments ? sortedFindings.slice(0, maxComments) : sortedFindings;

  return budgetedFindings.flatMap((finding) => {
    const mapped = mapFindingToDiff(reviewRequest, finding);
    if (!mapped) {
      return [];
    }

    return [{ finding, mappedLine: mapped.line }];
  });
}

function createInlineCommentMatchKey(path: string, line: number, title: string): string {
  return [path, String(line), title].join(':');
}
