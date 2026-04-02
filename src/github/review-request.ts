import type { GitHubInstallationClient } from './app-client.js';
import { parseReviewRequest, ReviewSchemaError } from '../review/schema.js';
import type { ReviewRequest } from '../review/review-engine.js';

const MAX_CHANGED_FILES = 100;
const MAX_DIFF_CHARACTERS = 150_000;

export class GitHubReviewRequestError extends Error {
  readonly code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED';

  constructor(code: 'STALE_HEAD_SHA' | 'GITHUB_PR_CONTEXT_FAILED', message: string) {
    super(message);
    this.name = 'GitHubReviewRequestError';
    this.code = code;
  }
}

export interface BuildGitHubReviewRequestInput {
  readonly client: GitHubInstallationClient;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly expectedHeadSha: string;
}

export async function buildGitHubReviewRequest(input: BuildGitHubReviewRequestInput): Promise<ReviewRequest> {
  try {
    const [pullRequest, files, diff] = await Promise.all([
      input.client.getPullRequest({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
      }),
      input.client.listPullRequestFiles({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
      }),
      input.client.getPullRequestDiff({
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
      }),
    ]);

    if (pullRequest.headSha !== input.expectedHeadSha) {
      throw new GitHubReviewRequestError(
        'STALE_HEAD_SHA',
        'Pull request head SHA changed before review context was collected',
      );
    }

    return parseReviewRequest({
      repository: input.repository,
      pullRequestNumber: input.pullRequestNumber,
      headSha: pullRequest.headSha,
      title: pullRequest.title,
      body: pullRequest.body,
      diff: diff.slice(0, MAX_DIFF_CHARACTERS),
      files: files.slice(0, MAX_CHANGED_FILES).map((file) => ({
        path: file.path,
        additions: file.additions,
        deletions: file.deletions,
      })),
    });
  } catch (error) {
    if (error instanceof GitHubReviewRequestError) {
      throw error;
    }

    if (error instanceof ReviewSchemaError) {
      throw new GitHubReviewRequestError('GITHUB_PR_CONTEXT_FAILED', error.message);
    }

    throw new GitHubReviewRequestError('GITHUB_PR_CONTEXT_FAILED', 'Failed to build the GitHub review request');
  }
}
