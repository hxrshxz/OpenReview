import type { ReviewFinding, ReviewRequest } from '../review/review-engine.js';

export interface DiffMappedFinding {
  readonly path: string;
  readonly line: number;
  readonly side: 'RIGHT';
}

export function mapFindingToDiff(
  request: ReviewRequest,
  finding: ReviewFinding,
): DiffMappedFinding | null {
  if (finding.line < 1) return null;

  const fileDiff = extractFileDiff(request.diff, finding.path);

  if (!fileDiff) {
    return null;
  }

  let currentNewLine = 0;
  let insideHunk = false;
  const lines = fileDiff.split('\n');

  for (const line of lines) {
    const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      currentNewLine = Number(header[1]);
      insideHunk = true;
      continue;
    }

    if (
      line.startsWith('diff --git ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('\\ ') ||
      (!insideHunk && line === '')
    ) {
      continue;
    }

    if (line.startsWith('rename ') || line.startsWith('similarity ') || line.startsWith('index ')) {
      continue;
    }

    if (line.startsWith('-')) {
      continue;
    }

    if (finding.line === currentNewLine) {
      return {
        path: finding.path,
        line: currentNewLine,
        side: 'RIGHT',
      };
    }

    currentNewLine += 1;
  }

  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&');
}

function extractFileDiff(diff: string, filePath: string): string | null {
  const diffSections = diff.split(/^diff --git /m).filter((section) => section.trim() !== '');
  const escapedPath = escapeRegExp(filePath);

  let fileSection: string | null = null;

  for (let i = 0; i < diffSections.length; i++) {
    const normalizedSection = `diff --git ${diffSections[i]}`;
    if (new RegExp(` b/${escapedPath}(\\s|$)`).test(normalizedSection)) {
      fileSection = normalizedSection;
      break;
    }
  }

  // Also match renamed files
  if (!fileSection) {
    for (let i = 0; i < diffSections.length; i++) {
      if (diffSections[i]?.includes(`rename to ${filePath}`)) {
        fileSection = `diff --git ${diffSections[i]}`;
        break;
      }
    }
  }

  if (fileSection && (fileSection.includes('Binary files') || fileSection.includes('GIT binary patch'))) {
    return null;
  }

  return fileSection;
}
