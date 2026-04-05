import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';
import { buildServerRuntime, type ServerRuntime } from '../../src/http/server.js';
import { createReviewEngine } from '../../src/review/review-engine.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';
import { makeTestEnv, TEST_ADMIN_TOKEN } from '../support/env.js';

const execFileAsync = promisify(execFile);

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M004 S04 expansion assembly', () => {
  const runtimes: ServerRuntime[] = [];
  const fixtures: GitFixtureRepo[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      await runtimes.pop()?.close();
    }

    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }

    while (tempDirs.length > 0) {
      await rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('proves hosted memory-backed review, admin/dashboard inspection, persisted state, and CLI parity together', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m004-s04-'));
    tempDirs.push(tempDir);
    const env = makeTestEnv({
      DATABASE_PATH: join(tempDir, 'openreview.sqlite'),
      OPENREVIEW_PROVIDER: 'anthropic',
      ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
    });
    const provider = {
      name: 'assembly-stub',
      model: 'assembly-stub-model',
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

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'Expansion assembly fixture.',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([
            {
              path: 'src/github/webhook-handler.ts',
              additions: 4,
              deletions: 1,
            },
          ]),
          getPullRequestDiff: vi.fn().mockResolvedValue(
            '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n',
          ),
          getRepositoryContent: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
            if (path === 'README.md') {
              return '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n';
            }
            if (path === 'package.json') {
              return JSON.stringify({ name: 'openreview-fixture-repo', scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' } });
            }
            if (path === 'tsconfig.json') {
              return JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } });
            }
            if (path === 'docs/architecture.md') {
              return '# Architecture\n\nWebhook signature validation must always use the raw request body.\n';
            }
            return null;
          }),
        }),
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
      reviewEngine: createReviewEngine(provider),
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
        'x-github-delivery': 'delivery-m004-s04-001',
        'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, webhookBody),
      },
      payload: webhookBody,
    });

    expect(response.statusCode).toBe(202);
    expect(runtime.store.listReviewRuns()[0]).toEqual(
      expect.objectContaining({
        reviewResult: expect.objectContaining({
          outcome: 'success',
        }),
        reviewRequest: expect.objectContaining({
          memoryContext: expect.objectContaining({
            diagnostics: expect.objectContaining({
              selectionStatus: 'hit',
            }),
          }),
        }),
      }),
    );

    const admin = await runtime.app.inject({ method: 'GET', url: '/admin', headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` } });
    expect(admin.statusCode).toBe(200);
    expect(admin.body).toContain('OpenReview Admin');
    expect(admin.body).toContain('memory: hit');

    const overview = await runtime.app.inject({ method: 'GET', url: '/admin/api/overview', headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` } });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toEqual(
      expect.objectContaining({
        recentRuns: expect.arrayContaining([
          expect.objectContaining({
            outcome: 'success',
            memorySelectionStatus: 'hit',
          }),
        ]),
      }),
    );

    const inspectRuns = await execFileAsync('npx', ['tsx', 'scripts/inspect-runs.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: env.NODE_ENV,
        LOG_LEVEL: env.LOG_LEVEL,
        PORT: String(env.PORT),
        DATABASE_PATH: env.DATABASE_PATH,
        GITHUB_APP_ID: env.GITHUB_APP_ID,
        GITHUB_APP_PRIVATE_KEY: env.GITHUB_APP_PRIVATE_KEY,
        GITHUB_WEBHOOK_SECRET: env.GITHUB_WEBHOOK_SECRET,
        GITHUB_API_BASE_URL: env.GITHUB_API_BASE_URL,
        OPENREVIEW_PROVIDER: env.OPENREVIEW_PROVIDER,
        ANTHROPIC_BASE_URL: env.ANTHROPIC_BASE_URL,
        ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
        ANTHROPIC_MODEL: env.ANTHROPIC_MODEL,
        ANTHROPIC_VERSION: env.ANTHROPIC_VERSION,
        OPENROUTER_BASE_URL: env.OPENROUTER_BASE_URL,
        OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
        OPENROUTER_MODEL: env.OPENROUTER_MODEL,
        OPENAI_COMPAT_BASE_URL: env.OPENAI_COMPAT_BASE_URL,
        OPENAI_COMPAT_API_KEY: env.OPENAI_COMPAT_API_KEY,
        OPENAI_COMPAT_MODEL: env.OPENAI_COMPAT_MODEL,
        OPENAI_COMPAT_PROVIDER_NAME: env.OPENAI_COMPAT_PROVIDER_NAME,
      },
    });
    expect(inspectRuns.stdout).toContain('"selectionStatus": "hit"');
    expect(inspectRuns.stdout).toContain('"runSummaries"');

    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);
    const inspectMemory = await execFileAsync('npx', ['tsx', 'scripts/inspect-memory.ts', '--cwd', repo.cwd, '--target', 'staged'], {
      cwd: process.cwd(),
      env: process.env,
    });
    expect(inspectMemory.stdout).toContain('"selectionStatus": "hit"');

    const cliResult = await runOpenReviewCli(['--staged', '--cwd', repo.cwd], {
      reviewEngine: createReviewEngine(provider),
    });
    expect(cliResult.exitCode).toBe(0);
    expect(cliResult.stdout).toContain('selection: hit');
  });
});
