/**
 * Transform raw unified diff into LLM-optimized format.
 *
 * Based on PR-Agent's __new_hunk__ / __old_hunk__ pattern:
 * - Clear section labels instead of @@
 * - Line numbers on new code for finding references
 * - File path as header
 * - + prefix preserved on additions
 */

export interface FormattedHunk {
  readonly newHunk: string;
  readonly oldHunk: string;
}

export interface FormattedFileDiff {
  readonly filePath: string;
  readonly hunks: readonly FormattedHunk[];
  readonly renameOnly: boolean;
  readonly binary: boolean;
}

/**
 * Extract the file path from a `diff --git a/... b/...` header line.
 * Returns the path from the `b/` side (the destination).
 */
function extractFilePath(header: string): string {
  // Match "diff --git a/path b/path"
  const match = header.match(/^diff --git a\/.+ b\/(.+)$/);
  return match?.[1] ?? 'unknown';
}

/**
 * Parse the start line number for the new file from a `@@ ... @@` header.
 * Format: `@@ -oldStart[,oldCount] +newStart[,newCount] @@`
 */
function parseHunkStart(hunkHeader: string): number {
  const match = hunkHeader.match(/\+(\d+)/);
  return match ? Number(match[1]) : 1;
}

/**
 * Detect whether a file section represents a binary file.
 */
function isBinarySection(section: string): boolean {
  return /^Binary files .+ differ$/m.test(section);
}

/**
 * Detect whether a file section is a rename-only change (no hunks).
 */
function isRenameOnly(section: string): boolean {
  return /^rename from /m.test(section) && /^rename to /m.test(section) && !section.includes('@@');
}

/**
 * Format a single hunk into new_hunk and old_hunk sections.
 *
 * new_hunk: context + added lines with [lineNo] prefix.
 *   Added lines additionally get a `+` after the line number.
 *   Context lines get a space (no +/-).
 *
 * old_hunk: context + removed lines, indented with two spaces.
 *   Removed lines are prefixed with `-`.
 *   Context lines are prefixed with a space.
 */
function formatHunk(hunkBody: string, startLine: number): FormattedHunk {
  const lines = hunkBody.split('\n');
  const newLines: string[] = [];
  const oldLines: string[] = [];

  let newLineNo = startLine;

  for (const line of lines) {
    if (line.length === 0) {
      // Blank line in the diff — treat as context
      newLines.push(`[${newLineNo}] `);
      oldLines.push('   ');
      newLineNo++;
      continue;
    }

    const prefix = line[0];
    const content = line.slice(1);

    switch (prefix) {
      case '+':
        // Added line — appears only in new_hunk
        newLines.push(`[${newLineNo}]+${content}`);
        newLineNo++;
        break;
      case '-':
        // Removed line — appears only in old_hunk
        oldLines.push(`  -${content}`);
        break;
      case ' ':
        // Context line — appears in both
        newLines.push(`[${newLineNo}] ${content}`);
        oldLines.push(`   ${content}`);
        newLineNo++;
        break;
      case '\\':
        // "\ No newline at end of file" — skip
        break;
      default:
        // Unexpected prefix — treat as context to be safe
        newLines.push(`[${newLineNo}] ${line}`);
        oldLines.push(`   ${line}`);
        newLineNo++;
        break;
    }
  }

  return {
    newHunk: newLines.join('\n'),
    oldHunk: oldLines.join('\n'),
  };
}

/**
 * Parse and format a single file section of the diff.
 */
function formatFileSection(section: string): FormattedFileDiff | undefined {
  const trimmed = section.trim();
  if (trimmed.length === 0) return undefined;

  // First line should be the diff --git header (or we reconstruct it)
  const firstNewline = trimmed.indexOf('\n');
  const headerLine = firstNewline === -1 ? trimmed : trimmed.slice(0, firstNewline);
  const filePath = extractFilePath(headerLine);

  if (isBinarySection(trimmed)) {
    return { filePath, hunks: [], renameOnly: false, binary: true };
  }

  if (isRenameOnly(trimmed)) {
    return { filePath, hunks: [], renameOnly: true, binary: false };
  }

  // Split on @@ hunk headers
  const hunkParts = trimmed.split(/^@@[^@]*@@[^\n]*/m);
  // Extract the @@ headers themselves for line number info
  const hunkHeaders = [...trimmed.matchAll(/^@@[^@]*@@[^\n]*/gm)].map((m) => m[0]);

  const hunks: FormattedHunk[] = [];

  for (let i = 0; i < hunkHeaders.length; i++) {
    const startLine = parseHunkStart(hunkHeaders[i]!);
    // hunkParts[i+1] is the body after the i-th @@ header
    const body = hunkParts[i + 1];
    if (body === undefined) continue;

    // Strip leading newline from hunk body
    const trimmedBody = body.startsWith('\n') ? body.slice(1) : body;
    // Strip trailing newline
    const cleanBody = trimmedBody.endsWith('\n') ? trimmedBody.slice(0, -1) : trimmedBody;

    if (cleanBody.length === 0) continue;

    hunks.push(formatHunk(cleanBody, startLine));
  }

  return { filePath, hunks, renameOnly: false, binary: false };
}

/**
 * Transform raw unified diff into LLM-optimized format.
 *
 * Input: raw unified diff (standard `diff --git` format)
 * Output: LLM-friendly format with clear section labels, line numbers,
 *         and file paths as markdown headers.
 */
export function formatDiffForLLM(rawDiff: string): string {
  if (rawDiff.trim().length === 0) return '';

  // Split by "diff --git" keeping the header with each section
  const sections = rawDiff.split(/^(?=diff --git )/m).filter((s) => s.trim());

  const formatted: string[] = [];

  for (const section of sections) {
    const file = formatFileSection(section);
    if (file === undefined) continue;

    if (file.binary) {
      formatted.push(`## File: ${file.filePath}\n\n_Binary file, skipped._`);
      continue;
    }

    if (file.renameOnly) {
      formatted.push(`## File: ${file.filePath}\n\n_Renamed, no content changes._`);
      continue;
    }

    if (file.hunks.length === 0) continue;

    const hunkSections = file.hunks.map(
      (h) => `---new_hunk---\n${h.newHunk}\n\n---old_hunk---\n${h.oldHunk}`,
    );

    formatted.push(`## File: ${file.filePath}\n\n${hunkSections.join('\n\n')}`);
  }

  return formatted.join('\n\n');
}
