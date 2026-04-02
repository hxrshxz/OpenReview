import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

import { parseRepoReviewConfig, RepoConfigValidationError, type RepoReviewConfig } from './repo-config.js';

export async function loadLocalRepoReviewConfig(cwd: string, filename = '.openreview.yml'): Promise<RepoReviewConfig | undefined> {
  try {
    const content = await readFile(join(cwd, filename), 'utf8');
    return parseRepoReviewConfig(parseYaml(content));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return undefined;
    }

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
