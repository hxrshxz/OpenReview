import crypto from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';
import { buildServerRuntime, type ServerRuntime } from '../../src/http/server.js';
import { buildGitHubReviewRequest } from '../../src/github/review-request.js';
import { createStoreBackedReviewMemoryEmbeddingCache } from '../../src/review/review-memory-embeddings.js';
import { loadGitHubReviewMemory } from '../../src/review/review-memory.js';
import { createReviewEngine } from '../../src/review/review-engine.js';
import { selectReviewMemoryContext } from '../../src/review/review-memory-retrieval.js';
import { createReviewStateStore } from '../../src/storage/sqlite.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M004 S02 memory usefulness proof', () => {
  const runtimes: ServerRuntime[] = [];
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      await runtimes.pop()?.close();
    }

    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('changes hosted and CLI review outcomes only when relevant memory is retrieved', async () => {
    const provider = {
      name: 'usefulness-stub',
      model: 'usefulness-stub-model',
      review: vi.fn().mockImplementation(async ({ prompt }) => {
        if (prompt.user.includes('raw request body')) {
          return {
            outcome: 'success',
            summary: 'Found one high-risk issue in the webhook path.',
            findings: [
              {
                path: 'src/github/webhook-handler.ts',
                line: 2,
                severity: 'high',
                title: 'Signature validation can be bypassed',
                body: 'The raw body must be part of the signature verification input.',
              },
            ],
          };
        }

        return {
          outcome: 'neutral',
          summary: 'No actionable issues found.',
          findings: [],
        };
      }),
    };
    const reviewEngine = createReviewEngine(provider);
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const installationClient = {
      getPullRequest: vi.fn().mockResolvedValue({
        title: 'PR 42',
        body: 'Memory usefulness fixture.',
        headSha: 'abc123def456',
      }),
      listPullRequestFiles: vi.fn().mockResolvedValue([
        {
          path: 'src/github/webhook-handler.ts',
          additions: 4,
          deletions: 1,
        },
      ]),
      getPullRequestDiff: vi
        .fn()
        .mockResolvedValue(
          '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
        ),
      getRepositoryContent: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
        if (path === 'README.md') {
          return '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n';
        }
        if (path === 'package.json') {
          return JSON.stringify({
            name: 'openreview-fixture-repo',
            scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' },
          });
        }
        if (path === 'tsconfig.json') {
          return JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } });
        }
        if (path === 'docs/architecture.md') {
          return '# Architecture\n\nWebhook signature validation must always use the raw request body.\n';
        }
        return null;
      }),
    };

    const hostedRequest = await buildGitHubReviewRequest({
      client: installationClient,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      expectedHeadSha: 'abc123def456',
    });
    expect(hostedRequest.memoryContext?.diagnostics?.selectionStatus).toBe('hit');

    const baselineHosted = await reviewEngine.review({
      ...hostedRequest,
      memoryContext: undefined,
    });
    expect(baselineHosted.outcome).toBe('neutral');

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(installationClient),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          listIssueComments: vi.fn().mockResolvedValue([]),
          createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          createReviewComment: vi.fn().mockResolvedValue({ id: 'review_comment_1' }),
        }),
      },
      reviewEngine,
    });
    runtimes.push(runtime);

    const webhookBody = JSON.stringify({
      action: 'opened',
      installation: { id: 7 },
      number: 42,
      pull_request: {
        number: 42,
        head: { sha: 'abc123def456' },
      },
      repository: { full_name: 'octo-org/openreview-fixtures' },
    });

    const response = await runtime.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-m004-s02-001',
        'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, webhookBody),
      },
      payload: webhookBody,
    });

    expect(response.statusCode).toBe(202);
    expect(runtime.store.listReviewRuns()[0]?.reviewResult?.outcome).toBe('success');

    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);
    const cliRequest = await import('../../src/cli/local-review-request.js').then(
      ({ buildLocalReviewRequest }) =>
        buildLocalReviewRequest({ target: { mode: 'staged' }, cwd: repo.cwd }),
    );
    expect(cliRequest.memoryContext?.diagnostics?.selectionStatus).toBe('hit');

    const baselineCli = await reviewEngine.review({
      ...cliRequest,
      memoryContext: undefined,
    });
    expect(baselineCli.outcome).toBe('neutral');

    const cliResult = await runOpenReviewCli(['--staged', '--cwd', repo.cwd], { reviewEngine });
    expect(cliResult.exitCode).toBe(0);
    expect(cliResult.stdout).toContain('selection: hit');
    expect(provider.review).toHaveBeenCalledTimes(4);
  });

  it('persists deterministic repo-memory embeddings and degrades gracefully when the head becomes stale', async () => {
    const store = createReviewStateStore({ databasePath: ':memory:' });
    try {
      const scorer = {
        embed: vi.fn(async (text: string) => [text.length, text.split(/\s+/).length]),
        score: vi.fn((left: readonly number[], right: readonly number[]) =>
          left.reduce((sum, value, index) => sum + value * (right[index] ?? 0), 0),
        ),
      };
      const client = {
        getPullRequest: vi.fn(),
        listPullRequestFiles: vi.fn(),
        getPullRequestDiff: vi.fn(),
        getRepositoryContent: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
          if (path === 'README.md') {
            return '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n';
          }
          if (path === 'docs/architecture.md') {
            return '# Architecture\n\nWebhook signature validation must always use the raw request body.\n';
          }
          if (path === 'package.json') {
            return JSON.stringify({
              name: 'openreview-fixture-repo',
              scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' },
            });
          }
          if (path === 'tsconfig.json') {
            return JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } });
          }
          return null;
        }),
      };
      const embeddingCache = createStoreBackedReviewMemoryEmbeddingCache(store);

      const memoryContext = await loadGitHubReviewMemory({
        client,
        repository: 'octo-org/openreview-fixtures',
        headSha: 'abc123def456',
        embeddingScorer: scorer,
        embeddingCache,
      });

      expect(memoryContext).toBeDefined();
      const initialEmbedCalls = scorer.embed.mock.calls.length;
      expect(
        store.findRepoMemoryEmbedding({
          repository: 'octo-org/openreview-fixtures',
          headSha: 'abc123def456',
          sourcePath: 'README.md',
        }),
      ).toEqual(expect.objectContaining({ sourcePath: 'README.md' }));
      expect(
        store.findRepoMemoryEmbedding({
          repository: 'octo-org/openreview-fixtures',
          headSha: 'abc123def456',
          sourcePath: 'docs/architecture.md',
        }),
      ).toEqual(expect.objectContaining({ sourcePath: 'docs/architecture.md' }));
      expect(initialEmbedCalls).toBeGreaterThan(0);

      await loadGitHubReviewMemory({
        client,
        repository: 'octo-org/openreview-fixtures',
        headSha: 'abc123def456',
        embeddingScorer: scorer,
        embeddingCache,
      });

      expect(scorer.embed).toHaveBeenCalledTimes(initialEmbedCalls);

      const staleSelection = selectReviewMemoryContext({
        memoryContext: memoryContext!,
        activeHeadSha: 'def789ghi000',
        files: [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }],
        diff: '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
      });

      expect(staleSelection.diagnostics?.selectionStatus).toBe('stale');
      expect(staleSelection.selectedSources?.length).toBeGreaterThan(0);
    } finally {
      store.close();
    }
  });

  it('attaches hosted gotcha context when store and installation id are available', async () => {
    const store = createReviewStateStore({ databasePath: ':memory:' });
    try {
      store.upsertGotcha({
        installationId: 7,
        repo: 'octo-org/openreview-fixtures',
        patternType: 'accepted_risk',
        category: 'security',
        title: 'Webhook raw body handling',
        description: 'Webhook signature verification changes should preserve raw body handling.',
        filePattern: 'src/github/**',
      });

      const installationClient = {
        getPullRequest: vi.fn().mockResolvedValue({
          title: 'PR 42',
          body: 'Gotcha wiring fixture.',
          headSha: 'abc123def456',
        }),
        listPullRequestFiles: vi.fn().mockResolvedValue([
          {
            path: 'src/github/webhook-handler.ts',
            additions: 4,
            deletions: 1,
          },
        ]),
        getPullRequestDiff: vi
          .fn()
          .mockResolvedValue(
            '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
          ),
        getRepositoryContent: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
          if (path === 'README.md') {
            return '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n';
          }
          if (path === 'package.json') {
            return JSON.stringify({
              name: 'openreview-fixture-repo',
              scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' },
            });
          }
          if (path === 'tsconfig.json') {
            return JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } });
          }
          if (path === 'docs/architecture.md') {
            return '# Architecture\n\nWebhook signature validation must always use the raw request body.\n';
          }
          return null;
        }),
      };

      const request = await buildGitHubReviewRequest({
        client: installationClient,
        installationId: 7,
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        expectedHeadSha: 'abc123def456',
        store,
      });

      // With governed memory wiring, gotcha data flows through the governed memory
      // fallback path. The gotchaContext field is skipped when governed memory is present.
      // The gotcha data should appear in governedMemoryContext.learnedGuidance instead.
      expect(request.governedMemoryContext).toBeDefined();
      expect(request.governedMemoryContext!.learnedGuidance).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            content: expect.stringContaining('Webhook raw body handling'),
          }),
        ]),
      );
      // Legacy gotchaContext should NOT be present when governed memory is available
      expect(request.gotchaContext).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('prefers approved governed memories over legacy gotchas in hosted request assembly', async () => {
    const store = createReviewStateStore({ databasePath: ':memory:' });
    try {
      store.insertMemory({
        repoId: 'octo-org/openreview-fixtures',
        kind: 'learned_preference',
        content: 'Preserve raw request body during webhook signature verification.',
        lifecycleState: 'approved',
        evidenceStrength: 'strong',
      });
      store.upsertGotcha({
        installationId: 7,
        repo: 'octo-org/openreview-fixtures',
        patternType: 'accepted_risk',
        category: 'security',
        title: 'Legacy gotcha should not drive prompt rules',
        description:
          'Legacy scalar gotcha path should be fallback-only when governed memory exists.',
        filePattern: 'src/github/**',
      });

      const installationClient = {
        getPullRequest: vi.fn().mockResolvedValue({
          title: 'PR 42',
          body: 'Governed memory priority fixture.',
          headSha: 'abc123def456',
        }),
        listPullRequestFiles: vi.fn().mockResolvedValue([
          {
            path: 'src/github/webhook-handler.ts',
            additions: 4,
            deletions: 1,
          },
        ]),
        getPullRequestDiff: vi
          .fn()
          .mockResolvedValue(
            '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
          ),
        getRepositoryContent: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
          if (path === 'README.md') {
            return '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n';
          }
          if (path === 'package.json') {
            return JSON.stringify({
              name: 'openreview-fixture-repo',
              scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' },
            });
          }
          if (path === 'tsconfig.json') {
            return JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } });
          }
          if (path === 'docs/architecture.md') {
            return '# Architecture\n\nWebhook signature validation must always use the raw request body.\n';
          }
          return null;
        }),
      };

      const request = await buildGitHubReviewRequest({
        client: installationClient,
        installationId: 7,
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        expectedHeadSha: 'abc123def456',
        store,
      });

      expect(request.governedMemoryContext?.staticRules).toContain(
        'Preserve raw request body during webhook signature verification.',
      );
      expect(request.promptRules).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: 'learned_preference',
            content:
              '[CAUTION] repo-rule: Preserve raw request body during webhook signature verification.',
          }),
        ]),
      );
      expect(request.promptRules).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            content: expect.stringContaining('Legacy gotcha should not drive prompt rules'),
          }),
        ]),
      );
    } finally {
      store.close();
    }
  });

  it('does NOT include gotchaContext when governed memory exists and is non-empty', async () => {
    const store = createReviewStateStore({ databasePath: ':memory:' });
    try {
      // Insert governed memory so it becomes available
      store.insertMemory({
        repoId: 'octo-org/openreview-fixtures',
        kind: 'learned_preference',
        content: 'Always validate webhook signatures with raw body.',
        lifecycleState: 'approved',
        evidenceStrength: 'strong',
      });
      // Insert a legacy gotcha that would normally appear
      store.upsertGotcha({
        installationId: 7,
        repo: 'octo-org/openreview-fixtures',
        patternType: 'accepted_risk',
        category: 'security',
        title: 'Webhook raw body handling',
        description: 'Webhook signature verification changes should preserve raw body handling.',
        filePattern: 'src/github/**',
      });

      const installationClient = {
        getPullRequest: vi.fn().mockResolvedValue({
          title: 'PR 42',
          body: 'Gotcha skip test.',
          headSha: 'abc123def456',
        }),
        listPullRequestFiles: vi.fn().mockResolvedValue([
          {
            path: 'src/github/webhook-handler.ts',
            additions: 4,
            deletions: 1,
          },
        ]),
        getPullRequestDiff: vi
          .fn()
          .mockResolvedValue(
            '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
          ),
        getRepositoryContent: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
          if (path === 'README.md') {
            return '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n';
          }
          if (path === 'package.json') {
            return JSON.stringify({
              name: 'openreview-fixture-repo',
              scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' },
            });
          }
          if (path === 'tsconfig.json') {
            return JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } });
          }
          if (path === 'docs/architecture.md') {
            return '# Architecture\n\nWebhook signature validation must always use the raw request body.\n';
          }
          return null;
        }),
      };

      const request = await buildGitHubReviewRequest({
        client: installationClient,
        installationId: 7,
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        expectedHeadSha: 'abc123def456',
        store,
      });

      // Governed memory should be present
      expect(request.governedMemoryContext).toBeDefined();
      expect(request.governedMemoryContext!.staticRules.length).toBeGreaterThan(0);

      // gotchaContext should NOT be present when governed memory is available
      expect(request.gotchaContext).toBeUndefined();
    } finally {
      store.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Task 11: Retrieval degradation regression tests
// ---------------------------------------------------------------------------

describe('M004 S02 retrieval degradation regressions', () => {
  it('memory retrieval degrades gracefully when embedding scorer throws', async () => {
    const failingScorer = {
      embed: vi.fn(async () => {
        throw new Error('Embedding service unavailable');
      }),
      score: vi.fn(() => 0),
    };

    const client = {
      getPullRequest: vi.fn(),
      listPullRequestFiles: vi.fn(),
      getPullRequestDiff: vi.fn(),
      getRepositoryContent: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
        if (path === 'README.md') return '# Fixture Repo\n';
        if (path === 'package.json') return JSON.stringify({ name: 'test' });
        if (path === 'tsconfig.json') return JSON.stringify({ compilerOptions: {} });
        return null;
      }),
    };

    // Should NOT throw, just degrade
    const memoryContext = await loadGitHubReviewMemory({
      client,
      repository: 'test/degradation-repo',
      headSha: 'test-sha-123',
      embeddingScorer: failingScorer,
    });

    // Memory context should still be usable even without embeddings
    expect(memoryContext).toBeDefined();
    expect(memoryContext?.sources.length).toBeGreaterThan(0);
  });

  it('selectReviewMemoryContext returns reasonable result with empty sources', () => {
    const selected = selectReviewMemoryContext({
      memoryContext: {
        repository: 'test/empty-repo',
        headSha: 'abc123',
        generatedAt: '2026-04-08T00:00:00Z',
        summary: 'Empty memory',
        sources: [],
        diagnostics: { candidateCount: 0, sourceCount: 0 },
      },
      activeHeadSha: 'abc123',
      files: [{ path: 'src/index.ts', additions: 1, deletions: 0 }],
      diff: '@@ -1,2 +1,4 @@\n+ console.log("hello")\n',
    });

    expect(selected.selectedSources).toEqual([]);
    expect(selected.diagnostics?.selectionStatus).toBe('miss');
  });

  it('selectReviewMemoryContext handles stale head SHA without crashing', () => {
    const selected = selectReviewMemoryContext({
      memoryContext: {
        repository: 'test/stale-repo',
        headSha: 'old-sha-111',
        generatedAt: '2026-01-01T00:00:00Z',
        summary: 'Old memory snapshot',
        sources: [{ path: 'docs/readme.md', title: 'README', excerpt: 'Some old content.' }],
        diagnostics: { candidateCount: 1, sourceCount: 1 },
      },
      activeHeadSha: 'new-sha-999',
      files: [{ path: 'src/auth.ts', additions: 10, deletions: 2 }],
      diff: '@@ -1,2 +1,4 @@\n+ verifyToken(token)\n',
    });

    // Should gracefully degrade to stale with best-effort sources
    expect(selected.diagnostics?.selectionStatus).toBe('stale');
    expect(selected.selectedSources).toBeDefined();
    expect(selected.selectedSources!.length).toBeGreaterThan(0);
  });
});
