import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';

// TODO: Add @octokit/plugin-retry and @octokit/plugin-throttling for Octokit-level
// resilience (automatic retries on 5xx and rate-limit throttling). Requires npm install.

import type { Env } from '../config/env.js';
import { splitRepository, normalizePrivateKey } from './utils.js';

export interface PullRequestSummary {
  readonly title: string;
  readonly body: string;
  readonly headSha: string;
}

export interface PullRequestFileSummary {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface CompareCommitsResult {
  /** The unified diff between the two commits, if available. */
  readonly diff: string | null;
  /** The merge-base commit SHA used for comparison. */
  readonly mergeBaseSha: string;
  /** Total number of commits between base and head. */
  readonly totalCommits: number;
}

export interface GitHubInstallationClient {
  getPullRequest(input: {
    repository: string;
    pullRequestNumber: number;
  }): Promise<PullRequestSummary>;
  listPullRequestFiles(input: {
    repository: string;
    pullRequestNumber: number;
  }): Promise<PullRequestFileSummary[]>;
  getPullRequestDiff(input: { repository: string; pullRequestNumber: number }): Promise<string>;
  getRepositoryContent?(input: {
    repository: string;
    path: string;
    ref?: string;
  }): Promise<string | null>;
  compareCommits?(input: {
    repository: string;
    base: string;
    head: string;
  }): Promise<CompareCommitsResult>;
}

export interface GitHubInstallationClientFactory {
  createInstallationClient(installationId: number): GitHubInstallationClient;
}

export interface CreateGitHubInstallationClientFactoryOptions {
  readonly env: Pick<Env, 'GITHUB_APP_ID' | 'GITHUB_APP_PRIVATE_KEY' | 'GITHUB_API_BASE_URL'>;
}

export function createGitHubInstallationClientFactory(
  options: CreateGitHubInstallationClientFactoryOptions,
): GitHubInstallationClientFactory {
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

      return new OctokitInstallationClient(octokit);
    },
  };
}

class OctokitInstallationClient implements GitHubInstallationClient {
  constructor(private readonly octokit: Octokit) {}

  async getPullRequest(input: {
    repository: string;
    pullRequestNumber: number;
  }): Promise<PullRequestSummary> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await this.octokit.rest.pulls.get({
      owner,
      repo,
      pull_number: input.pullRequestNumber,
    });

    return {
      title: response.data.title,
      body: response.data.body ?? '',
      headSha: response.data.head.sha,
    };
  }

  async listPullRequestFiles(input: {
    repository: string;
    pullRequestNumber: number;
  }): Promise<PullRequestFileSummary[]> {
    const { owner, repo } = splitRepository(input.repository);
    const files = await this.octokit.paginate(this.octokit.rest.pulls.listFiles, {
      owner,
      repo,
      pull_number: input.pullRequestNumber,
      per_page: 100,
    });

    return files.map((file) => ({
      path: file.filename,
      additions: file.additions,
      deletions: file.deletions,
    }));
  }

  async getPullRequestDiff(input: {
    repository: string;
    pullRequestNumber: number;
  }): Promise<string> {
    const { owner, repo } = splitRepository(input.repository);
    const response = await this.octokit.request('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
      owner,
      repo,
      pull_number: input.pullRequestNumber,
      headers: {
        accept: 'application/vnd.github.v3.diff',
      },
    });

    if (typeof response.data !== 'string') {
      throw new Error('GitHub pull request diff response was not a string');
    }

    return response.data;
  }

  async getRepositoryContent(input: {
    repository: string;
    path: string;
    ref?: string;
  }): Promise<string | null> {
    const { owner, repo } = splitRepository(input.repository);

    try {
      const response = await this.octokit.rest.repos.getContent({
        owner,
        repo,
        path: input.path,
        ...(input.ref ? { ref: input.ref } : {}),
      });

      if (
        Array.isArray(response.data) ||
        response.data.type !== 'file' ||
        typeof response.data.content !== 'string'
      ) {
        return null;
      }

      return Buffer.from(response.data.content, 'base64').toString('utf8');
    } catch (error) {
      if (isNotFoundError(error)) {
        return null;
      }

      throw error;
    }
  }

  async compareCommits(input: {
    repository: string;
    base: string;
    head: string;
  }): Promise<CompareCommitsResult> {
    const { owner, repo } = splitRepository(input.repository);

    // Request the comparison in diff format
    const diffResponse = await this.octokit.request(
      'GET /repos/{owner}/{repo}/compare/{basehead}',
      {
        owner,
        repo,
        basehead: `${input.base}...${input.head}`,
        headers: {
          accept: 'application/vnd.github.v3.diff',
        },
      },
    );

    // Separately fetch JSON metadata for merge base and commit count
    const jsonResponse = await this.octokit.rest.repos.compareCommits({
      owner,
      repo,
      base: input.base,
      head: input.head,
    });

    return {
      diff: typeof diffResponse.data === 'string' ? diffResponse.data : null,
      mergeBaseSha: jsonResponse.data.merge_base_commit.sha,
      totalCommits: jsonResponse.data.total_commits,
    };
  }
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status?: unknown }).status === 404
  );
}
