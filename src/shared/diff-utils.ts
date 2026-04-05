export interface TruncateDiffResult {
  readonly diff: string;
  readonly truncated: boolean;
}

export function truncateDiff(diff: string, maxLines: number): TruncateDiffResult {
  const lines = diff.split('\n');
  const truncated = lines.length > maxLines;
  return {
    diff: truncated ? lines.slice(0, maxLines).join('\n') : diff,
    truncated,
  };
}
