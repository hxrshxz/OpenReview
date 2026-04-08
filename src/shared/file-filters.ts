/** File patterns excluded by default — lock files, generated artifacts, binary assets */
export const DEFAULT_EXCLUDED_PATTERNS: readonly string[] = [
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'Gemfile.lock',
  'Cargo.lock',
  'poetry.lock',
  'composer.lock',
  'go.sum',
  '*.min.js',
  '*.min.css',
  '*.map',
  '*.snap',
  '*.svg',
  '*.png',
  '*.jpg',
  '*.jpeg',
  '*.gif',
  '*.ico',
  '*.webp',
  '*.woff',
  '*.woff2',
  '*.ttf',
  '*.eot',
  '*.mp3',
  '*.mp4',
  '*.pdf',
  '*.zip',
  '*.tar.gz',
  '*.tgz',
  '*.generated.*',
  '*.pb.go',
  '*.pb.ts',
];

export function isDefaultExcluded(filePath: string): boolean {
  const basename = filePath.split('/').pop() ?? filePath;
  return DEFAULT_EXCLUDED_PATTERNS.some((pattern) => {
    if (pattern.startsWith('*') && pattern.includes('.', 1)) {
      // Glob-like extension match: *.min.js, *.map, etc.
      const suffix = pattern.slice(1); // e.g., '.min.js'
      return basename.endsWith(suffix);
    }
    // Exact basename match: package-lock.json, yarn.lock, etc.
    return basename === pattern;
  });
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
