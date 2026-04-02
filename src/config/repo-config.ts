export interface RepoReviewConfig {
  readonly instructions?: string;
  readonly paths?: {
    readonly include?: readonly string[];
    readonly exclude?: readonly string[];
  };
  readonly triggers?: {
    readonly automatic?: boolean;
    readonly commands?: boolean;
  };
  readonly limits?: {
    readonly maxFiles?: number;
    readonly maxDiffLines?: number;
  };
}

export class RepoConfigValidationError extends Error {
  readonly code = 'REPO_CONFIG_INVALID';
  readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(issues: ReadonlyArray<{ path: string; message: string }>) {
    super('Repository review config failed validation');
    this.name = 'RepoConfigValidationError';
    this.issues = issues;
  }
}

export function parseRepoReviewConfig(_input: unknown): RepoReviewConfig {
  throw new Error('S02_REPO_CONFIG_NOT_IMPLEMENTED');
}
