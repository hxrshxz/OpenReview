import { parse as parseYaml } from 'yaml';

import { parseRepoReviewConfig, type RepoReviewConfig, RepoConfigValidationError } from '../config/repo-config.js';
import type { GitHubInstallationClient } from './app-client.js';

export const DEFAULT_REPO_CONFIG_PATH = '.openreview.yml';

export async function loadRepoReviewConfig(input: {
  client: GitHubInstallationClient;
  repository: string;
  ref?: string;
  path?: string;
}): Promise<RepoReviewConfig | undefined> {
  if (!input.client.getRepositoryContent) {
    return undefined;
  }

  const content = await input.client.getRepositoryContent({
    repository: input.repository,
    path: input.path ?? DEFAULT_REPO_CONFIG_PATH,
    ...(input.ref ? { ref: input.ref } : {}),
  });

  if (!content) {
    return undefined;
  }

  try {
    return parseRepoReviewConfig(parseYaml(content));
  } catch (error) {
    if (error instanceof RepoConfigValidationError) {
      throw error;
    }

    throw new RepoConfigValidationError([
      {
        path: 'root',
        message: 'Repository review config was not valid YAML',
      },
    ]);
  }
}
