import {
  decideExclusionPolicy,
  DEFAULT_EXCLUDED_PATTERNS,
  type ExclusionDecision,
  type ExclusionPolicyInput,
} from './exclusion-policy.js';

export { DEFAULT_EXCLUDED_PATTERNS };

export function getDefaultExclusionDecision(
  input: string | ExclusionPolicyInput,
): ExclusionDecision {
  return decideExclusionPolicy(typeof input === 'string' ? { filePath: input } : input);
}

export function isDefaultExcluded(input: string | ExclusionPolicyInput): boolean {
  return !getDefaultExclusionDecision(input).include;
}

/**
 * Filter diff sections, keeping only those whose file path passes the predicate.
 * The predicate receives the `b/` path from each `diff --git` header.
 */
export function filterDiffSections(
  diff: string,
  shouldInclude: (filePath: string) => boolean,
): string {
  const sections = diff.split(/^diff --git /m);
  if (sections.length <= 1) {
    return diff;
  }

  const filteredSections = sections
    .slice(1)
    .map((section) => `diff --git ${section}`)
    .filter((section) => {
      const match = /^diff --git a\/.+ b\/(.+)$/m.exec(section);
      if (!match?.[1]) return true;
      return shouldInclude(match[1]);
    });

  return filteredSections.join('\n');
}
