import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';

import type { Env } from '../config/env.js';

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

export interface GitHubInstallationClient {
  getPullRequest(input: { repository: string; pullRequestNumber: number }): Promise<PullRequestSummary>;
  listPullRequestFiles(input: { repository: string; pullRequestNumber: number }): Promise<PullRequestFileSummary[]>;
  getPullRequestDiff(input: { repository: string; pullRequestNumber: number }): Promise<string>;
  getRepositoryContent?(input: { repository: string; path: string; ref?: string }): Promise<string | null>;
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

  async getPullRequest(input: { repository: string; pullRequestNumber: number }): Promise<PullRequestSummary> {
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

  async listPullRequestFiles(input: { repository: string; pullRequestNumber: number }): Promise<PullRequestFileSummary[]> {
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

  async getPullRequestDiff(input: { repository: string; pullRequestNumber: number }): Promise<string> {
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

  async getRepositoryContent(input: { repository: string; path: string; ref?: string }): Promise<string | null> {
    const { owner, repo } = splitRepository(input.repository);

    try {
      const response = await this.octokit.rest.repos.getContent({
        owner,
        repo,
        path: input.path,
        ...(input.ref ? { ref: input.ref } : {}),
      });

      if (Array.isArray(response.data) || response.data.type !== 'file' || typeof response.data.content !== 'string') {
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

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && (error as { status?: unknown }).status === 404;
}
