import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';

import type { Env } from '../config/env.js';
import { createInlineFindingPublisher } from './inline-publisher.js';
import { severityRank } from '../review/review-engine.js';
import type { ReviewResult } from '../review/review-engine.js';
import type { ReviewPublicationRecord, ReviewRunRecord, ReviewStateStore } from '../storage/sqlite.js';

const SUMMARY_MARKER = '<!-- openreview:summary -->';
const CHECK_RUN_NAME = 'OpenReview';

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
  listIssueComments(input: { repository: string; issueNumber: number }): Promise<Array<{ id: string; body: string }>>;
  createIssueComment(input: { repository: string; issueNumber: number; body: string }): Promise<{ id: string }>;
  updateIssueComment(input: { repository: string; commentId: string; body: string }): Promise<{ id: string }>;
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
  publishReviewRun(reviewRunId: string): Promise<ReviewPublicationRecord>;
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

      const checkRunId = priorPublication?.checkRunId
        ? (await client.updateCheckRun({
            repository: run.repository,
            checkRunId: priorPublication.checkRunId,
            status: 'in_progress',
            output,
          })).id
        : (await client.createCheckRun({
            repository: run.repository,
            headSha: run.headSha,
            status: 'in_progress',
            output,
          })).id;

      return options.store.upsertReviewPublication({
        reviewRunId,
        checkRunId,
        ...(priorPublication?.summaryCommentId ? { summaryCommentId: priorPublication.summaryCommentId } : {}),
      });
    },

    async publishReviewRun(reviewRunId) {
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
        priorPublication
        && priorPublication.reviewRunId !== reviewRunId
        && priorPublication.inlineCommentIds
        && priorPublication.inlineCommentIds.length > 0
        && client.deleteReviewComment
      ) {
        for (const commentId of priorPublication.inlineCommentIds) {
          await client.deleteReviewComment({
            repository: run.repository,
            commentId,
          });
        }

        options.store.markPublicationSuperseded(priorPublication.reviewRunId, reviewRunId);
      }

      const inlinePublisherClient = client.createReviewComment ? { createReviewComment: client.createReviewComment.bind(client) } : null;
      const maxComments = run.reviewRequest?.reviewPolicy?.limits?.maxComments;
      const inlinePublication = run.reviewRequest && inlinePublisherClient && result.findings.length > 0
        ? await createInlineFindingPublisher({ client: inlinePublisherClient }).publish({
            repository: run.repository,
            pullRequestNumber: run.pullRequestNumber,
            headSha: run.headSha,
            reviewRequest: run.reviewRequest,
            reviewResult: result,
            ...(maxComments ? { maxComments } : {}),
          })
        : null;
      const publicationState = determinePublicationState(result, inlinePublication?.status === 'partial');
      const output = createCompletedOutput(result, publicationState.status, inlinePublication?.diagnostics?.message);
      const summaryBody = createSummaryComment(run, result, publicationState.status, inlinePublication?.diagnostics?.message);

      const checkRunId = publicationSource?.checkRunId
        ? (await client.updateCheckRun({
            repository: run.repository,
            checkRunId: publicationSource.checkRunId,
            status: 'completed',
            conclusion: publicationState.conclusion,
            output,
          })).id
        : (await client.createCheckRun({
            repository: run.repository,
            headSha: run.headSha,
            status: 'completed',
            conclusion: publicationState.conclusion,
            output,
          })).id;

      const summaryCommentId = publicationSource?.summaryCommentId
        ? (await client.updateIssueComment({
            repository: run.repository,
            commentId: publicationSource.summaryCommentId,
            body: summaryBody,
          })).id
        : await upsertStickyComment(client, run, summaryBody);

      return options.store.upsertReviewPublication({
        reviewRunId,
        checkRunId,
        summaryCommentId,
        ...(inlinePublication ? { inlineCommentIds: inlinePublication.inlineComments.map((comment) => comment.commentId) } : {}),
        ...(inlinePublication?.diagnostics?.errorCode ? { inlineErrorCode: inlinePublication.diagnostics.errorCode } : {}),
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
    const response = await this.octokit.rest.checks.create({
      owner,
      repo,
      name: CHECK_RUN_NAME,
      head_sha: input.headSha,
      status: input.status,
      ...(input.conclusion ? { conclusion: input.conclusion } : {}),
      output: input.output,
    });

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
    const response = await this.octokit.rest.checks.update({
      owner,
      repo,
      check_run_id: Number(input.checkRunId),
      status: input.status,
      ...(input.conclusion ? { conclusion: input.conclusion } : {}),
      output: input.output,
    });

    return { id: String(response.data.id) };
  }

  async listIssueComments(input: { repository: string; issueNumber: number }): Promise<Array<{ id: string; body: string }>> {
    const { owner, repo } = splitRepository(input.repository);
    const comments = await this.octokit.paginate(this.octokit.rest.issues.listComments, {
      owner,
      repo,
      issue_number: input.issueNumber,
      per_page: 100,
    });

    return comments.map((comment) => ({
      id: String(comment.id),
      body: comment.body ?? '',
    }));
  }

  async createIssueComment(input: { repository: string; issueNumber: number; body: string }): Promise<{ id: string }> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await this.octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: input.issueNumber,
      body: input.body,
    });

    return { id: String(response.data.id) };
  }

  async updateIssueComment(input: { repository: string; commentId: string; body: string }): Promise<{ id: string }> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await this.octokit.rest.issues.updateComment({
      owner,
      repo,
      comment_id: Number(input.commentId),
      body: input.body,
    });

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
    const response = await this.octokit.rest.pulls.createReviewComment({
      owner,
      repo,
      pull_number: input.pullRequestNumber,
      commit_id: input.headSha,
      path: input.path,
      line: input.line,
      side: input.side,
      body: input.body,
    });

    return { id: String(response.data.id) };
  }

  async deleteReviewComment(input: { repository: string; commentId: string }): Promise<void> {
    const { owner, repo } = splitRepository(input.repository);
    await this.octokit.rest.pulls.deleteReviewComment({
      owner,
      repo,
      comment_id: Number(input.commentId),
    });
  }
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
  const existing = (await client.listIssueComments({
    repository: run.repository,
    issueNumber: run.pullRequestNumber,
  })).find((comment) => comment.body.includes(SUMMARY_MARKER));

  if (existing) {
    return (await client.updateIssueComment({
      repository: run.repository,
      commentId: existing.id,
      body,
    })).id;
  }

  return (await client.createIssueComment({
    repository: run.repository,
    issueNumber: run.pullRequestNumber,
    body,
  })).id;
}

function createInProgressOutput(run: ReviewRunRecord): { title: string; summary: string; text: string } {
  return {
    title: 'OpenReview is analyzing this pull request',
    summary: `Review run ${run.id} is collecting context and generating review output.`,
    text: `Repository: ${run.repository}\nPull Request: #${run.pullRequestNumber}\nHead SHA: ${run.headSha}`,
  };
}

function createCompletedOutput(
  result: ReviewResult,
  status: 'success' | 'partial' | 'failed',
  inlineDiagnosticsMessage?: string,
): { title: string; summary: string; text: string } {
  return {
    title: status === 'failed'
      ? 'OpenReview could not complete successfully'
      : status === 'partial'
        ? 'OpenReview completed with degraded output'
        : 'OpenReview completed successfully',
    summary: result.summary,
    text: renderFindingsAndDiagnostics(result, inlineDiagnosticsMessage),
  };
}

function createSummaryComment(
  run: ReviewRunRecord,
  result: ReviewResult,
  status: 'success' | 'partial' | 'failed',
  inlineDiagnosticsMessage?: string,
): string {
  const statusLabel = status === 'success' ? 'success' : status === 'partial' ? 'partial' : 'failure';

  return [
    SUMMARY_MARKER,
    `## OpenReview — ${statusLabel}`,
    '',
    `Run: \`${run.id}\``,
    `Head SHA: \`${run.headSha}\``,
    '',
    result.summary,
    '',
    renderOptionalSummarySections(result),
    '',
    renderFindingsSection(result),
    '',
    renderDiagnosticsSection(result, inlineDiagnosticsMessage),
  ].join('\n');
}

function renderFindingsSection(result: ReviewResult): string {
  if (result.findings.length === 0) {
    return 'No actionable findings were reported.';
  }

  const sorted = [...result.findings].sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  return [
    '### Findings',
    ...sorted.map((finding) => {
      const lines = [`- **${finding.severity.toUpperCase()}** ${finding.path}:${finding.line} — ${finding.title}\n  ${finding.body}`];
      const securityParts = [finding.owaspCategory, finding.cweId].filter(Boolean);
      if (securityParts.length > 0) {
        lines.push(`  🔒 ${securityParts.join(' | ')}`);
      }
      return lines.join('\n');
    }),
  ].join('\n');
}

function renderOptionalSummarySections(result: ReviewResult): string {
  const lines: string[] = [];

  if (result.walkthroughSummary) {
    lines.push('### Walkthrough Summary', result.walkthroughSummary);
  }

  if (result.riskSummary) {
    if (lines.length > 0) {
      lines.push('');
    }
    lines.push('### Risk Summary', result.riskSummary);
  }

  if (result.prComplexity) {
    if (lines.length > 0) {
      lines.push('');
    }
    lines.push(
      '### PR Complexity',
      `Files: ${result.prComplexity.fileCount} | +${result.prComplexity.totalAdditions} / -${result.prComplexity.totalDeletions} | Concerns: ${result.prComplexity.concernCount}`,
      result.prComplexity.verdict,
    );
  }

  return lines.join('\n');
}

function renderDiagnosticsSection(result: ReviewResult, inlineDiagnosticsMessage?: string): string {
  const diagnostics = result.diagnostics;

  if (!diagnostics && !inlineDiagnosticsMessage) {
    return 'Diagnostics: none';
  }

  const lines = ['### Diagnostics'];

  if (diagnostics?.provider) {
    lines.push(`- provider: ${diagnostics.provider}`);
  }

  if (diagnostics?.model) {
    lines.push(`- model: ${diagnostics.model}`);
  }

  if (diagnostics?.errorCode) {
    lines.push(`- errorCode: ${diagnostics.errorCode}`);
  }

  if (diagnostics?.message) {
    lines.push(`- message: ${diagnostics.message}`);
  }

  if (diagnostics?.warnings && diagnostics.warnings.length > 0) {
    lines.push(`- warnings: ${diagnostics.warnings.join('; ')}`);
  }

  if (typeof diagnostics?.latencyMs === 'number') {
    lines.push(`- latencyMs: ${diagnostics.latencyMs}`);
  }

  if (inlineDiagnosticsMessage) {
    lines.push(`- inlinePublication: ${inlineDiagnosticsMessage}`);
  }

  return lines.join('\n');
}

function renderFindingsAndDiagnostics(result: ReviewResult, inlineDiagnosticsMessage?: string): string {
  return [renderFindingsSection(result), '', renderDiagnosticsSection(result, inlineDiagnosticsMessage)].join('\n');
}

function determinePublicationState(result: ReviewResult, hasInlineDegradation = false): {
  status: 'success' | 'partial' | 'failed';
  conclusion: 'success' | 'neutral' | 'failure';
} {
  if (result.outcome === 'failure') {
    return {
      status: 'failed',
      conclusion: 'failure',
    };
  }

  if (hasInlineDegradation || result.diagnostics?.errorCode || (result.diagnostics?.warnings?.length ?? 0) > 0) {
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

function splitRepository(repository: string): { owner: string; repo: string } {
  const [owner, repo] = repository.split('/');

  if (!owner || !repo) {
    throw new Error(`Invalid repository name: ${repository}`);
  }

  return { owner, repo };
}

function normalizePrivateKey(value: string): string {
  return value.includes('\\n') ? value.replace(/\\n/g, '\n') : value;
}
