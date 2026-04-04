import crypto from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';
import { buildServerRuntime, type ServerRuntime } from '../../src/http/server.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function createWebhookBody(headSha: string): string {
  return JSON.stringify({
    action: 'opened',
    installation: { id: 7 },
    number: 42,
    pull_request: {
      number: 42,
      head: { sha: headSha },
    },
    repository: { full_name: 'octo-org/openreview-fixtures' },
  });
}

describe('M003 S01 provider selection integration', () => {
  const runtimes: ServerRuntime[] = [];
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    vi.unstubAllGlobals();

    while (runtimes.length > 0) {
      await runtimes.pop()?.close();
    }

    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('runs the hosted review loop through the selected OpenAI-compatible provider path', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  outcome: 'success',
                  summary: 'Found one high-risk issue in the webhook path.',
                  findings: [
                    {
                      path: 'src/github/webhook-handler.ts',
                      line: 27,
                      severity: 'high',
                      title: 'Signature validation can be bypassed',
                      body: 'The raw body must be part of the signature verification input.',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const env = makeTestEnv({
      DATABASE_PATH: ':memory:',
      OPENREVIEW_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_PROVIDER_NAME: 'openai',
      OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
      OPENAI_COMPAT_API_KEY: 'sk-test-secret',
    });

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'Provider selection fixture.',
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
    });
    runtimes.push(runtime);

    const body = createWebhookBody('abc123def456');
    const response = await runtime.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-openai-provider-001',
        'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
      },
      payload: body,
    });

    expect(response.statusCode).toBe(202);
    expect(runtime.store.listReviewRuns()).toEqual([
      expect.objectContaining({
        deliveryId: 'delivery-openai-provider-001',
        phase: 'reviewed',
        status: 'completed',
        reviewResult: expect.objectContaining({
          diagnostics: expect.objectContaining({
            provider: 'openai',
            model: 'gpt-4.1-mini',
          }),
        }),
      }),
    ]);

    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall?.[0]).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('runs the local CLI through the selected provider env and renders provider diagnostics', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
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
                }),
              },
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    const env = makeTestEnv({
      OPENREVIEW_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_PROVIDER_NAME: 'openai',
      OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
      OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
      OPENAI_COMPAT_API_KEY: 'sk-test-secret',
    });

    const result = await runOpenReviewCli(['--staged', '--cwd', repo.cwd], { env });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('provider: openai');
    expect(result.stdout).toContain('model: gpt-4.1-mini');
  });
});
