import { createHash } from 'node:crypto';

import type { ReviewMemorySource } from './contracts.js';
import type { ReviewStateStore } from '../storage/sqlite.js';

export interface ReviewMemoryEmbeddingScorer {
  embed(text: string): Promise<readonly number[]>;
  score(queryEmbedding: readonly number[], sourceEmbedding: readonly number[]): number;
}

export interface ReviewMemoryEmbeddingCacheEntry {
  readonly contentHash: string;
  readonly embedding: readonly number[];
}

export interface ReviewMemoryEmbeddingCache {
  get(input: {
    repository: string;
    headSha: string;
    sourcePath: string;
  }):
    | Promise<ReviewMemoryEmbeddingCacheEntry | null | undefined>
    | ReviewMemoryEmbeddingCacheEntry
    | null
    | undefined;
  set(input: {
    repository: string;
    headSha: string;
    sourcePath: string;
    contentHash: string;
    embedding: readonly number[];
  }): Promise<void> | void;
}

export interface ResolvedReviewMemorySourceEmbedding {
  readonly path: string;
  readonly contentHash: string;
  readonly embedding: readonly number[];
  readonly status: 'cached' | 'computed';
}

export function normalizeReviewMemorySourceText(source: ReviewMemorySource): string {
  return [source.path, source.title, source.excerpt]
    .join('\n')
    .replace(/\r/g, '')
    .replace(/\t/g, '  ')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n');
}

export function createReviewMemorySourceContentHash(source: ReviewMemorySource): string {
  return createHash('sha256').update(normalizeReviewMemorySourceText(source)).digest('hex');
}

export async function resolveReviewMemorySourceEmbeddings(input: {
  repository: string;
  headSha: string;
  sources: readonly ReviewMemorySource[];
  scorer: ReviewMemoryEmbeddingScorer;
  cache?: ReviewMemoryEmbeddingCache;
}): Promise<ResolvedReviewMemorySourceEmbedding[]> {
  const embeddings: ResolvedReviewMemorySourceEmbedding[] = [];

  for (const source of input.sources) {
    const normalizedText = normalizeReviewMemorySourceText(source);
    const contentHash = createHash('sha256').update(normalizedText).digest('hex');
    const cached = await input.cache?.get({
      repository: input.repository,
      headSha: input.headSha,
      sourcePath: source.path,
    });

    if (cached && cached.contentHash === contentHash && cached.embedding.length > 0) {
      embeddings.push({
        path: source.path,
        contentHash,
        embedding: cached.embedding,
        status: 'cached',
      });
      continue;
    }

    const embedding = await input.scorer.embed(normalizedText);
    await input.cache?.set({
      repository: input.repository,
      headSha: input.headSha,
      sourcePath: source.path,
      contentHash,
      embedding,
    });
    embeddings.push({
      path: source.path,
      contentHash,
      embedding,
      status: 'computed',
    });
  }

  return embeddings;
}

export function scoreReviewMemorySourceEmbedding(input: {
  scorer: Pick<ReviewMemoryEmbeddingScorer, 'score'>;
  queryEmbedding: readonly number[];
  sourceEmbedding: readonly number[];
}): number {
  return input.scorer.score(input.queryEmbedding, input.sourceEmbedding);
}

export function createStoreBackedReviewMemoryEmbeddingCache(
  store: Pick<ReviewStateStore, 'findRepoMemoryEmbedding' | 'upsertRepoMemoryEmbedding'>,
): ReviewMemoryEmbeddingCache {
  return {
    get(input) {
      const cached = store.findRepoMemoryEmbedding(input);
      if (!cached) {
        return undefined;
      }

      try {
        const embedding = JSON.parse(cached.embeddingJson) as unknown;
        if (!Array.isArray(embedding) || embedding.some((value) => typeof value !== 'number')) {
          return undefined;
        }

        return {
          contentHash: cached.contentHash,
          embedding,
        };
      } catch {
        return undefined;
      }
    },

    set(input) {
      store.upsertRepoMemoryEmbedding({
        repository: input.repository,
        headSha: input.headSha,
        sourcePath: input.sourcePath,
        contentHash: input.contentHash,
        embeddingJson: JSON.stringify([...input.embedding]),
      });
    },
  };
}
