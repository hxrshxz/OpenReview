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

export const MAX_DIFF_CHARACTERS = 150_000;

export function preTruncateDiff(
  diff: string,
  maxChars = MAX_DIFF_CHARACTERS,
): { diff: string; charTruncated: boolean } {
  if (diff.length <= maxChars) return { diff, charTruncated: false };
  return { diff: diff.slice(0, maxChars), charTruncated: true };
}
