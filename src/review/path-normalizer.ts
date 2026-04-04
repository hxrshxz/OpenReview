import type { ReviewResult } from './contracts.js';

export function extractPathsFromDiff(diff: string): Set<string> {
  const paths = new Set<string>();
  const regex = /^diff --git a\/.+ b\/(.+)$/gm;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(diff)) !== null) {
    if (match[1] !== undefined) {
      paths.add(match[1]);
    }
  }

  return paths;
}

export function normalizeFindingPaths(result: ReviewResult, knownPaths: Set<string>): ReviewResult {
  if (result.findings.length === 0) {
    return result;
  }

  const normalizedFindings = result.findings.map((finding) => {
    if (knownPaths.has(finding.path)) {
      return finding;
    }

    // Try suffix match: find a knownPath that ends with `/${finding.path}` or equals `finding.path`
    const candidates = [...knownPaths].filter(
      (knownPath) => knownPath === finding.path || knownPath.endsWith(`/${finding.path}`),
    );

    if (candidates.length === 1) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      return { ...finding, path: candidates[0]! };
    }

    if (candidates.length > 1) {
      // Prefer exact match, then shortest (most specific suffix)
      const exactMatch = candidates.find((c) => c === finding.path);
      if (exactMatch) {
        return { ...finding, path: exactMatch };
      }

      // Pick the one whose suffix most closely matches (shortest extra prefix)
      const bestMatch = candidates.reduce((a, b) => (a.length < b.length ? a : b));
      return { ...finding, path: bestMatch };
    }

    // No match — keep as-is
    return finding;
  });

  return { ...result, findings: normalizedFindings };
}
