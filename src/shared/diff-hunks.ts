export interface ParsedDiffHunkHeader {
  readonly header: string;
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
}

export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface ParsedDiffFile {
  readonly filePath: string;
  readonly binary: boolean;
  readonly renameOnly: boolean;
  readonly changedLineRanges: readonly LineRange[];
  readonly deletedLineRanges?: readonly LineRange[];
  readonly lines?: readonly string[];
  readonly hunks: readonly ParsedDiffHunkHeader[];
}

export interface ChangedLineHunk {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly deletedOnly?: boolean;
}

const DIFF_HEADER_PREFIX = 'diff --git ';

export function parseDiffHunks(diff: string): ParsedDiffFile[] {
  if (diff.trim().length === 0) {
    return [];
  }

  const normalizedDiff = diff.replace(/\r\n/g, '\n');
  const sections = normalizedDiff
    .split(/^(?=diff --git )/m)
    .filter((section) => section.trim().length > 0);
  const files: ParsedDiffFile[] = [];

  for (const section of sections) {
    const parsed = parseFileSection(section);
    if (parsed !== undefined) {
      files.push(parsed);
    }
  }

  return files;
}

export function collectChangedLineHunks(files: readonly ParsedDiffFile[]): ChangedLineHunk[] {
  const hunks: ChangedLineHunk[] = [];

  for (const file of files) {
    for (const range of file.changedLineRanges) {
      hunks.push({
        path: file.filePath,
        startLine: range.start,
        endLine: range.end,
      });
    }

    for (const range of file.deletedLineRanges ?? []) {
      const overlapsChangedRange = file.hunks.some((hunk) => {
        const blockMappings = mapHunkDeletionBlocksToNewRanges(hunk, file);
        return blockMappings.some(
          (mapping) =>
            range.start <= mapping.deletedRange.end &&
            range.end >= mapping.deletedRange.start &&
            mapping.newRange !== null,
        );
      });

      if (!overlapsChangedRange) {
        hunks.push({
          path: file.filePath,
          startLine: range.start,
          endLine: range.end,
          deletedOnly: true,
        });
      }
    }
  }

  return hunks;
}

function mapHunkDeletionBlocksToNewRanges(
  hunk: ParsedDiffHunkHeader,
  file: ParsedDiffFile,
): Array<{ deletedRange: LineRange; newRange: LineRange | null }> {
  const mappings: Array<{ deletedRange: LineRange; newRange: LineRange | null }> = [];
  const hunkLines = getHunkBodyLines(file.lines ?? [], hunk.header);

  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  let pendingDeletedStart: number | null = null;
  let pendingAddedStart: number | null = null;

  const flush = () => {
    if (pendingDeletedStart === null) {
      pendingAddedStart = null;
      return;
    }

    mappings.push({
      deletedRange: { start: pendingDeletedStart, end: oldLine - 1 },
      newRange: pendingAddedStart === null ? null : { start: pendingAddedStart, end: newLine - 1 },
    });

    pendingDeletedStart = null;
    pendingAddedStart = null;
  };

  for (const line of hunkLines) {
    if (line.startsWith('-') && !line.startsWith('---')) {
      if (pendingDeletedStart === null) {
        flush();
        pendingDeletedStart = oldLine;
      }
      oldLine += 1;
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (pendingDeletedStart !== null && pendingAddedStart === null) {
        pendingAddedStart = newLine;
      }
      newLine += 1;
      continue;
    }

    flush();

    if (!line.startsWith('\\')) {
      oldLine += 1;
      newLine += 1;
    }
  }

  flush();

  return mappings;
}

function getHunkBodyLines(lines: readonly string[], header: string): string[] {
  const startIndex = lines.findIndex((line) => line === header);
  if (startIndex === -1) {
    return [];
  }

  const hunkLines: string[] = [];
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line.startsWith('@@ ')) {
      break;
    }

    hunkLines.push(line);
  }

  return hunkLines;
}

function parseFileSection(section: string): ParsedDiffFile | undefined {
  const trimmed = section.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const lines = trimmed.split('\n');
  const headerLine = lines[0];
  if (headerLine === undefined) {
    return undefined;
  }

  const filePath = extractDestinationPath(headerLine);
  const binary = isBinarySection(trimmed);
  const hunks = parseHunkHeaders(lines);
  const renameOnly = !binary && isRenameOnlySection(trimmed, hunks.length);

  if (binary || renameOnly) {
    return withDeletedLineRanges(
      {
        filePath,
        binary,
        renameOnly,
        changedLineRanges: [],
        hunks,
      },
      [],
      lines,
    );
  }

  return withDeletedLineRanges(
    {
      filePath,
      binary: false,
      renameOnly: false,
      changedLineRanges: parseChangedLineRanges(lines),
      hunks,
    },
    parseDeletedLineRanges(lines),
    lines,
  );
}

function withDeletedLineRanges(
  file: ParsedDiffFile,
  deletedLineRanges: readonly LineRange[],
  lines?: readonly string[],
): ParsedDiffFile {
  Object.defineProperty(file, 'deletedLineRanges', {
    value: deletedLineRanges,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  Object.defineProperty(file, 'lines', {
    value: lines ?? [],
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return file;
}

function extractDestinationPath(headerLine: string): string {
  if (!headerLine.startsWith(DIFF_HEADER_PREFIX)) {
    return 'unknown';
  }

  const remainder = headerLine.slice(DIFF_HEADER_PREFIX.length);
  const paths = parseDiffHeaderPaths(remainder);
  return paths[1] ?? 'unknown';
}

function parseDiffHeaderPaths(remainder: string): string[] {
  const trimmed = remainder.trim();
  if (trimmed.length === 0) {
    return [];
  }

  if (trimmed.startsWith('"')) {
    const sourcePath = readQuotedPath(trimmed, 0);
    if (sourcePath === undefined) {
      return [trimmed.slice(1)];
    }

    const remaining = trimmed.slice(sourcePath.nextIndex).trimStart();
    if (!remaining.startsWith('"')) {
      return [sourcePath.path, remaining];
    }

    const destinationPath = readQuotedPath(remaining, 0);
    if (destinationPath === undefined) {
      return [sourcePath.path, remaining.slice(1)];
    }

    return [sourcePath.path, destinationPath.path];
  }

  const destinationIndex = trimmed.lastIndexOf(' b/');
  if (destinationIndex !== -1) {
    return [trimmed.slice(0, destinationIndex), trimmed.slice(destinationIndex + 1)];
  }

  const firstSpace = trimmed.indexOf(' ');
  if (firstSpace === -1) {
    return [trimmed];
  }

  return [trimmed.slice(0, firstSpace), trimmed.slice(firstSpace + 1).trimStart()];
}

function readQuotedPath(
  input: string,
  startIndex: number,
): { readonly path: string; readonly nextIndex: number } | undefined {
  if (input[startIndex] !== '"') {
    return undefined;
  }

  let path = '';

  for (let index = startIndex + 1; index < input.length; index += 1) {
    const char = input[index];
    if (char === undefined) {
      break;
    }

    if (char === '\\') {
      const escaped = input[index + 1];
      if (escaped === undefined) {
        path += char;
        continue;
      }

      path += escaped;
      index += 1;
      continue;
    }

    if (char === '"') {
      return {
        path,
        nextIndex: index + 1,
      };
    }

    path += char;
  }

  return undefined;
}

function isBinarySection(section: string): boolean {
  return /^Binary files .+ differ$/m.test(section) || /^GIT binary patch$/m.test(section);
}

function isRenameOnlySection(section: string, hunkCount: number): boolean {
  return /^rename from /m.test(section) && /^rename to /m.test(section) && hunkCount === 0;
}

function parseHunkHeaders(lines: readonly string[]): ParsedDiffHunkHeader[] {
  const headers: ParsedDiffHunkHeader[] = [];

  for (const line of lines) {
    const parsed = parseHunkHeader(line);
    if (parsed !== undefined) {
      headers.push(parsed);
    }
  }

  return headers;
}

function parseHunkHeader(line: string): ParsedDiffHunkHeader | undefined {
  const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/);
  if (match === null) {
    return undefined;
  }

  return {
    header: line,
    oldStart: Number(match[1]),
    oldCount: Number(match[2] ?? '1'),
    newStart: Number(match[3]),
    newCount: Number(match[4] ?? '1'),
  };
}

function parseChangedLineRanges(lines: readonly string[]): LineRange[] {
  const ranges: LineRange[] = [];
  let newLine = 0;
  let currentRangeStart: number | null = null;

  for (const line of lines) {
    const hunkHeader = parseHunkHeader(line);
    if (hunkHeader !== undefined) {
      closeRange(ranges, currentRangeStart, newLine - 1);
      currentRangeStart = null;
      newLine = hunkHeader.newStart;
      continue;
    }

    if (newLine === 0) {
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (currentRangeStart === null) {
        currentRangeStart = newLine;
      }
      newLine += 1;
      continue;
    }

    if (line.startsWith('-') && !line.startsWith('---')) {
      closeRange(ranges, currentRangeStart, newLine - 1);
      currentRangeStart = null;
      continue;
    }

    if (line.startsWith('\\')) {
      continue;
    }

    closeRange(ranges, currentRangeStart, newLine - 1);
    currentRangeStart = null;
    newLine += 1;
  }

  closeRange(ranges, currentRangeStart, newLine - 1);
  return ranges;
}

function parseDeletedLineRanges(lines: readonly string[]): LineRange[] {
  const ranges: LineRange[] = [];
  let oldLine = 0;
  let currentRangeStart: number | null = null;

  for (const line of lines) {
    const hunkHeader = parseHunkHeader(line);
    if (hunkHeader !== undefined) {
      closeRange(ranges, currentRangeStart, oldLine - 1);
      currentRangeStart = null;
      oldLine = hunkHeader.oldStart;
      continue;
    }

    if (oldLine === 0) {
      continue;
    }

    if (line.startsWith('-') && !line.startsWith('---')) {
      if (currentRangeStart === null) {
        currentRangeStart = oldLine;
      }
      oldLine += 1;
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      closeRange(ranges, currentRangeStart, oldLine - 1);
      currentRangeStart = null;
      continue;
    }

    if (line.startsWith('\\')) {
      continue;
    }

    closeRange(ranges, currentRangeStart, oldLine - 1);
    currentRangeStart = null;
    oldLine += 1;
  }

  closeRange(ranges, currentRangeStart, oldLine - 1);
  return ranges;
}

function closeRange(ranges: LineRange[], start: number | null, end: number): void {
  if (start === null || end < start) {
    return;
  }

  ranges.push({ start, end });
}
