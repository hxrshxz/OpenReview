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
  const fileDiff = extractFileDiff(request.diff, finding.path);

  if (!fileDiff) {
    return null;
  }

  let currentNewLine = 0;
  const lines = fileDiff.split('\n');

  for (const line of lines) {
    const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      currentNewLine = Number(header[1]);
      continue;
    }

    if (line.startsWith('diff --git ') || line.startsWith('--- ') || line.startsWith('+++ ') || line === '') {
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

function extractFileDiff(diff: string, path: string): string | null {
  const sections = diff.split(/^diff --git /m).filter((section) => section.trim() !== '');

  for (const section of sections) {
    const normalizedSection = `diff --git ${section}`;
    if (normalizedSection.includes(` b/${path}`) || normalizedSection.includes(` a/${path}`)) {
      return normalizedSection;
    }
  }

  return null;
}
