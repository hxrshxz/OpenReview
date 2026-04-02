export interface LocalDiffTarget {
  readonly mode: 'staged' | 'worktree' | 'branch';
  readonly baseRef?: string;
}

export async function collectLocalGitDiff(_target: LocalDiffTarget): Promise<{
  repository: string;
  headRef: string;
  headSha: string;
  title: string;
  body: string;
  diff: string;
  files: Array<{ path: string; additions: number; deletions: number }>;
}> {
  throw new Error('S03_GIT_DIFF_NOT_IMPLEMENTED');
}
