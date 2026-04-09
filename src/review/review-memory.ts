import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { GitHubInstallationClient } from '../github/app-client.js';
import type { ReviewMemoryContext, ReviewMemorySource } from './contracts.js';
import {
  resolveReviewMemorySourceEmbeddings,
  type ReviewMemoryEmbeddingCache,
  type ReviewMemoryEmbeddingScorer,
} from './review-memory-embeddings.js';

/** Always fetched regardless of ecosystem. */
const UNIVERSAL_CANDIDATES = [
  'README.md',
  'CONTRIBUTING.md',
  'ARCHITECTURE.md',
  'CODEOWNERS',
  'AGENTS.md',
  'CLAUDE.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'docs/architecture.md',
  'docs/readme.md',
] as const;

/** Signature file → additional candidates to include when it exists. */
const ECOSYSTEM_CANDIDATES: ReadonlyArray<{ signature: string; extras: readonly string[] }> = [
  { signature: 'package.json', extras: ['package.json', 'tsconfig.json'] },
  { signature: 'pyproject.toml', extras: ['pyproject.toml', 'setup.cfg'] },
  { signature: 'Cargo.toml', extras: ['Cargo.toml'] },
  { signature: 'go.mod', extras: ['go.mod'] },
  { signature: 'build.gradle', extras: ['build.gradle'] },
  { signature: 'pom.xml', extras: ['pom.xml'] },
  { signature: 'Gemfile', extras: ['Gemfile'] },
];

/** Tooling & lint config — only fetched if the file actually exists. */
const TOOLING_CANDIDATES = [
  'Dockerfile',
  'docker-compose.yml',
  'Makefile',
  'justfile',
  '.eslintrc.json',
  '.eslintrc.js',
  '.eslintrc.yml',
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.yml',
  'ruff.toml',
  '.rubocop.yml',
] as const;

/** Lock files that should never be indexed. */
const LOCK_FILE_PATTERNS = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'Cargo.lock',
  'Gemfile.lock',
  'poetry.lock',
  'go.sum',
  'composer.lock',
]);

const MAX_SOURCES = 8;
const MAX_EXCERPT_LENGTH = 320;
const MAX_TEXT_LINES = 8;

interface ReviewMemoryDocument {
  readonly path: string;
  readonly content: string;
}

export function buildReviewMemorySourceSearchText(
  source: Pick<ReviewMemorySource, 'path' | 'title' | 'excerpt'>,
): string {
  return [source.path, source.title, source.excerpt].join(' ');
}

export async function loadGitHubReviewMemory(input: {
  client: GitHubInstallationClient;
  repository: string;
  headSha: string;
  embeddingScorer?: ReviewMemoryEmbeddingScorer;
  embeddingCache?: ReviewMemoryEmbeddingCache;
  now?: () => Date;
}): Promise<ReviewMemoryContext | undefined> {
  if (!input.client.getRepositoryContent) {
    return undefined;
  }

  const fetchFile = async (path: string): Promise<ReviewMemoryDocument | null> => {
    const content = await input.client.getRepositoryContent?.({
      repository: input.repository,
      path,
      ref: input.headSha,
    });
    return content ? { path, content } : null;
  };

  const candidates = await resolveCandidates((path: string) =>
    fetchFile(path).then((doc) => doc !== null),
  );

  const documents = (await Promise.all(candidates.map(fetchFile))).filter(
    (value): value is ReviewMemoryDocument => value !== null,
  );

  const context = buildReviewMemoryContext({
    repository: input.repository,
    headSha: input.headSha,
    documents,
    ...(input.now ? { now: input.now } : {}),
  });

  if (context && input.embeddingScorer) {
    await primeReviewMemoryEmbeddings({
      repository: input.repository,
      headSha: input.headSha,
      sources: context.sources,
      scorer: input.embeddingScorer,
      ...(input.embeddingCache ? { cache: input.embeddingCache } : {}),
    });
  }

  return context;
}

export async function loadLocalReviewMemory(input: {
  cwd: string;
  repository: string;
  headSha: string;
  embeddingScorer?: ReviewMemoryEmbeddingScorer;
  embeddingCache?: ReviewMemoryEmbeddingCache;
  now?: () => Date;
}): Promise<ReviewMemoryContext | undefined> {
  const fileExists = async (relativePath: string): Promise<boolean> => {
    try {
      await readFile(join(input.cwd, relativePath), 'utf8');
      return true;
    } catch {
      return false;
    }
  };

  const candidates = await resolveCandidates(fileExists);

  const documents = (
    await Promise.all(
      candidates.map(async (relativePath): Promise<ReviewMemoryDocument | null> => {
        try {
          const content = await readFile(join(input.cwd, relativePath), 'utf8');
          return { path: relativePath, content };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return null;
          }

          throw error;
        }
      }),
    )
  ).filter((value): value is ReviewMemoryDocument => value !== null);

  const context = buildReviewMemoryContext({
    repository: input.repository,
    headSha: input.headSha,
    documents,
    ...(input.now ? { now: input.now } : {}),
  });

  if (context && input.embeddingScorer) {
    await primeReviewMemoryEmbeddings({
      repository: input.repository,
      headSha: input.headSha,
      sources: context.sources,
      scorer: input.embeddingScorer,
      ...(input.embeddingCache ? { cache: input.embeddingCache } : {}),
    });
  }

  return context;
}

export function buildReviewMemoryContext(input: {
  repository: string;
  headSha: string;
  documents: readonly ReviewMemoryDocument[];
  now?: () => Date;
}): ReviewMemoryContext | undefined {
  const sources = input.documents
    .map(toMemorySource)
    .filter((value): value is ReviewMemorySource => value !== null)
    .slice(0, MAX_SOURCES);

  if (sources.length === 0) {
    return undefined;
  }

  const now = input.now ?? (() => new Date());
  const sourcePaths = sources.map((source) => source.path);

  return {
    repository: input.repository,
    headSha: input.headSha,
    generatedAt: now().toISOString(),
    summary: `Repo memory synthesized from ${sourcePaths.join(', ')}.`,
    sources,
    diagnostics: {
      candidateCount: input.documents.length,
      sourceCount: sources.length,
    },
  };
}

/**
 * Builds the candidate list using a tiered approach:
 * 1. Universal files — always included
 * 2. Ecosystem files — only if their signature file exists
 * 3. Tooling/lint config — only if they exist
 * Lock files are always skipped.
 */
async function resolveCandidates(exists: (path: string) => Promise<boolean>): Promise<string[]> {
  const candidates = new Set<string>();

  // Tier 1: Universal
  for (const path of UNIVERSAL_CANDIDATES) {
    candidates.add(path);
  }

  // Tier 2: Ecosystem — check signature file presence first
  for (const { signature, extras } of ECOSYSTEM_CANDIDATES) {
    if (await exists(signature)) {
      for (const extra of extras) {
        candidates.add(extra);
      }
    }
  }

  // Tier 3: Tooling & lint config — probe each
  for (const path of TOOLING_CANDIDATES) {
    if (await exists(path)) {
      candidates.add(path);
    }
  }

  // Remove lock files
  for (const lockFile of LOCK_FILE_PATTERNS) {
    candidates.delete(lockFile);
  }

  return [...candidates];
}

function toMemorySource(document: ReviewMemoryDocument): ReviewMemorySource | null {
  const excerpt = summarizeDocument(document);

  if (!excerpt) {
    return null;
  }

  return {
    path: document.path,
    title: titleForPath(document.path),
    excerpt,
  };
}

function summarizeDocument(document: ReviewMemoryDocument): string | null {
  if (document.path === 'package.json') {
    return summarizePackageJson(document.content);
  }

  const normalized = normalizeText(document.content);
  if (normalized === '') {
    return null;
  }

  const lines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, MAX_TEXT_LINES);

  if (lines.length === 0) {
    return null;
  }

  return truncate(lines.join(' '));
}

function summarizePackageJson(content: string): string | null {
  try {
    const parsed = JSON.parse(content) as {
      name?: string;
      type?: string;
      packageManager?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    const lines = [
      parsed.name ? `package: ${parsed.name}` : null,
      parsed.type ? `type: ${parsed.type}` : null,
      parsed.packageManager ? `packageManager: ${parsed.packageManager}` : null,
      parsed.scripts ? `scripts: ${Object.keys(parsed.scripts).slice(0, 8).join(', ')}` : null,
      parsed.dependencies
        ? `dependencies: ${Object.keys(parsed.dependencies).slice(0, 8).join(', ')}`
        : null,
      parsed.devDependencies
        ? `devDependencies: ${Object.keys(parsed.devDependencies).slice(0, 8).join(', ')}`
        : null,
    ].filter((line): line is string => line !== null && line.trim() !== '');

    return lines.length > 0 ? truncate(lines.join(' | ')) : null;
  } catch {
    return summarizeDocument({ path: 'package.txt', content });
  }
}

function titleForPath(path: string): string {
  switch (path) {
    case 'README.md':
      return 'Project README';
    case 'CONTRIBUTING.md':
      return 'Contributing guide';
    case 'ARCHITECTURE.md':
      return 'Architecture notes';
    case 'CODEOWNERS':
      return 'Code owners';
    case 'AGENTS.md':
      return 'AI agent instructions';
    case 'CLAUDE.md':
      return 'Claude AI instructions';
    case '.github/PULL_REQUEST_TEMPLATE.md':
      return 'PR template';
    case 'package.json':
      return 'Package manifest';
    case 'tsconfig.json':
      return 'TypeScript config';
    case 'pyproject.toml':
      return 'Python project config';
    case 'Cargo.toml':
      return 'Rust project config';
    case 'go.mod':
      return 'Go module config';
    case 'setup.cfg':
      return 'Python setup config';
    case 'build.gradle':
      return 'Gradle build config';
    case 'pom.xml':
      return 'Maven project config';
    case 'Gemfile':
      return 'Ruby gem dependencies';
    case 'Dockerfile':
      return 'Docker build config';
    case 'docker-compose.yml':
      return 'Docker Compose config';
    case 'Makefile':
      return 'Makefile';
    case 'justfile':
      return 'Justfile';
    case 'docs/readme.md':
      return 'Docs overview';
    case 'docs/architecture.md':
      return 'Architecture notes';
    default:
      // Lint config files
      if (path.startsWith('.eslintrc')) return 'ESLint config';
      if (path.startsWith('.prettierrc')) return 'Prettier config';
      if (path === 'ruff.toml') return 'Ruff linter config';
      if (path === '.rubocop.yml') return 'RuboCop config';
      return path;
  }
}

function normalizeText(value: string): string {
  return value.replace(/\r/g, '').replace(/\t/g, '  ').trim();
}

function truncate(value: string): string {
  return value.length > MAX_EXCERPT_LENGTH ? `${value.slice(0, MAX_EXCERPT_LENGTH - 1)}…` : value;
}

async function primeReviewMemoryEmbeddings(input: {
  repository: string;
  headSha: string;
  sources: readonly ReviewMemorySource[];
  scorer: ReviewMemoryEmbeddingScorer;
  cache?: ReviewMemoryEmbeddingCache;
}): Promise<void> {
  try {
    await resolveReviewMemorySourceEmbeddings(input);
  } catch {
    // Embeddings are an optional retrieval signal. Memory loading must degrade gracefully.
  }
}
