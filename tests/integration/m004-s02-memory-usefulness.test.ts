import crypto from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';
import { buildServerRuntime, type ServerRuntime } from '../../src/http/server.js';
import { buildGitHubReviewRequest } from '../../src/github/review-request.js';
import { createReviewEngine } from '../../src/review/review-engine.js';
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
      getPullRequestDiff: vi.fn().mockResolvedValue(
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
    const cliRequest = await import('../../src/cli/local-review-request.js').then(({ buildLocalReviewRequest }) =>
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
});
