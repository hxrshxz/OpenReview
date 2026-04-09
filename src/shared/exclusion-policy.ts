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

const DEFAULT_EXCLUDED_SEGMENTS = new Set([
  '.git',
  '.next',
  '.nuxt',
  '__pycache__',
  '.tox',
  '.venv',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'target',
  'third_party',
  'vendor',
  'venv',
]);

export type ExclusionReason =
  | 'included'
  | 'path-pattern'
  | 'gitattributes-generated'
  | 'gitattributes-vendored'
  | 'binary-content'
  | 'generated-content'
  | 'minified-content';

export interface GitAttributesMetadata {
  readonly linguistGenerated?: boolean;
  readonly linguistVendored?: boolean;
}

export interface ExclusionDecision {
  readonly include: boolean;
  readonly reason: ExclusionReason;
  readonly confidence: 'low' | 'medium' | 'high';
  readonly cheapTriage: 'review' | 'authoritative-exclude' | 'heuristic-exclude';
}

export interface ExclusionPolicyInput {
  readonly filePath: string;
  readonly contentSnippet?: string;
  readonly gitAttributes?: GitAttributesMetadata;
  readonly fileSizeBytes?: number;
  readonly binaryHint?: boolean;
}

export function decideExclusionPolicy(input: ExclusionPolicyInput): ExclusionDecision {
  if (input.gitAttributes?.linguistGenerated) {
    return {
      include: false,
      reason: 'gitattributes-generated',
      confidence: 'high',
      cheapTriage: 'authoritative-exclude',
    };
  }

  if (matchesPathPattern(input.filePath)) {
    return {
      include: false,
      reason: 'path-pattern',
      confidence: 'high',
      cheapTriage: 'authoritative-exclude',
    };
  }

  if (input.gitAttributes?.linguistVendored) {
    return {
      include: false,
      reason: 'gitattributes-vendored',
      confidence: 'high',
      cheapTriage: 'authoritative-exclude',
    };
  }

  if (input.binaryHint || looksBinary(input.contentSnippet)) {
    return {
      include: false,
      reason: 'binary-content',
      confidence: 'high',
      cheapTriage: 'heuristic-exclude',
    };
  }

  if (looksGenerated(input.contentSnippet)) {
    return {
      include: false,
      reason: 'generated-content',
      confidence: 'medium',
      cheapTriage: 'heuristic-exclude',
    };
  }

  if (looksMinified(input.contentSnippet, input.fileSizeBytes)) {
    return {
      include: false,
      reason: 'minified-content',
      confidence: 'medium',
      cheapTriage: 'heuristic-exclude',
    };
  }

  return {
    include: true,
    reason: 'included',
    confidence: 'high',
    cheapTriage: 'review',
  };
}

function matchesPathPattern(filePath: string): boolean {
  const basename = filePath.split('/').pop() ?? filePath;
  const segments = filePath.split('/');

  if (segments.some((segment) => DEFAULT_EXCLUDED_SEGMENTS.has(segment))) {
    return true;
  }

  return DEFAULT_EXCLUDED_PATTERNS.some((pattern) => {
    if (pattern.includes('*')) {
      return globToRegExp(pattern).test(basename);
    }

    return basename === pattern;
  });
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\*/g, '.*')}$`);
}

function looksBinary(contentSnippet: string | undefined): boolean {
  return contentSnippet?.includes('\0') ?? false;
}

function looksGenerated(contentSnippet: string | undefined): boolean {
  if (!contentSnippet) {
    return false;
  }

  const normalized = contentSnippet.toLowerCase();
  return (
    normalized.includes('do not edit') &&
    (normalized.includes('generated') ||
      normalized.includes('auto-generated') ||
      normalized.includes('automatically generated'))
  );
}

function looksMinified(
  contentSnippet: string | undefined,
  fileSizeBytes: number | undefined,
): boolean {
  if (!contentSnippet) {
    return false;
  }

  const newlineCount = (contentSnippet.match(/\n/g) ?? []).length;
  const longestLine = contentSnippet
    .split('\n')
    .reduce((max, line) => Math.max(max, line.length), 0);
  const semicolonCount = (contentSnippet.match(/;/g) ?? []).length;
  const effectiveSize = Math.max(contentSnippet.length, fileSizeBytes ?? 0);

  return newlineCount <= 1 && longestLine >= 500 && semicolonCount >= 2 && effectiveSize >= 1_000;
}
