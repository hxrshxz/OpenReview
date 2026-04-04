import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { GitHubInstallationClient } from '../github/app-client.js';
import type { ReviewMemoryContext, ReviewMemorySource } from './contracts.js';

const REVIEW_MEMORY_CANDIDATES = [
  'README.md',
  'package.json',
  'tsconfig.json',
  'docs/architecture.md',
  'docs/readme.md',
] as const;

const MAX_SOURCES = 5;
const MAX_EXCERPT_LENGTH = 320;
const MAX_TEXT_LINES = 8;

interface ReviewMemoryDocument {
  readonly path: string;
  readonly content: string;
}

export async function loadGitHubReviewMemory(input: {
  client: GitHubInstallationClient;
  repository: string;
  headSha: string;
  now?: () => Date;
}): Promise<ReviewMemoryContext | undefined> {
  if (!input.client.getRepositoryContent) {
    return undefined;
  }

  const documents = (await Promise.all(
    REVIEW_MEMORY_CANDIDATES.map(async (path): Promise<ReviewMemoryDocument | null> => {
      const content = await input.client.getRepositoryContent?.({
        repository: input.repository,
        path,
        ref: input.headSha,
      });

      return content ? { path, content } : null;
    }),
  )).filter((value): value is ReviewMemoryDocument => value !== null);

  return buildReviewMemoryContext({
    repository: input.repository,
    headSha: input.headSha,
    documents,
    ...(input.now ? { now: input.now } : {}),
  });
}

export async function loadLocalReviewMemory(input: {
  cwd: string;
  repository: string;
  headSha: string;
  now?: () => Date;
}): Promise<ReviewMemoryContext | undefined> {
  const documents = (await Promise.all(
    REVIEW_MEMORY_CANDIDATES.map(async (relativePath): Promise<ReviewMemoryDocument | null> => {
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
  )).filter((value): value is ReviewMemoryDocument => value !== null);

  return buildReviewMemoryContext({
    repository: input.repository,
    headSha: input.headSha,
    documents,
    ...(input.now ? { now: input.now } : {}),
  });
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
      candidateCount: REVIEW_MEMORY_CANDIDATES.length,
      sourceCount: sources.length,
    },
  };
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
      parsed.dependencies ? `dependencies: ${Object.keys(parsed.dependencies).slice(0, 8).join(', ')}` : null,
      parsed.devDependencies ? `devDependencies: ${Object.keys(parsed.devDependencies).slice(0, 8).join(', ')}` : null,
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
    case 'package.json':
      return 'Package manifest';
    case 'tsconfig.json':
      return 'TypeScript config';
    case 'docs/readme.md':
      return 'Docs overview';
    case 'docs/architecture.md':
      return 'Architecture notes';
    default:
      return path;
  }
}

function normalizeText(value: string): string {
  return value.replace(/\r/g, '').replace(/\t/g, '  ').trim();
}

function truncate(value: string): string {
  return value.length > MAX_EXCERPT_LENGTH ? `${value.slice(0, MAX_EXCERPT_LENGTH - 1)}…` : value;
}
