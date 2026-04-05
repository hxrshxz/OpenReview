import crypto from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GitHubWebhookError } from '../../src/github/webhook-handler.js';
import { buildApp } from '../../src/http/app.js';
import { ReviewRunnerError } from '../../src/jobs/review-runner.js';
import { buildServerRuntime, type ServerRuntime } from '../../src/http/server.js';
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

describe('S01 review loop integration shell', () => {
  const runtimes: ServerRuntime[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      const runtime = runtimes.pop();
      if (runtime) {
        await runtime.close();
      }
    }
  });

  it('serves /healthz from the Fastify app factory', async () => {
    const app = await buildApp({ env: makeTestEnv() });

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/healthz',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: 'ok',
        service: 'openreview',
        environment: 'test',
      });
    } finally {
      await app.close();
    }
  });

  it('preserves raw request bodies for future webhook verification work', async () => {
    const app = await buildApp({
      env: makeTestEnv(),
      registerRoutes(instance) {
        instance.post('/_test/raw-body', async (request) => ({
          parsedBody: request.body,
          rawBody: (request as { rawBody?: string }).rawBody,
        }));
      },
    });

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/_test/raw-body',
        headers: {
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ action: 'opened', deliveryId: '123' }),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        parsedBody: { action: 'opened', deliveryId: '123' },
        rawBody: '{"action":"opened","deliveryId":"123"}',
      });
    } finally {
      await app.close();
    }
  });

  it('maps typed webhook request errors to 400 responses', async () => {
    const body = createWebhookBody('typed-client-error-sha');
    const env = makeTestEnv();
    const app = await buildApp({
      env,
      githubWebhookHandler: {
        handleDelivery: vi.fn().mockRejectedValue(new GitHubWebhookError('INVALID_WEBHOOK_PAYLOAD', 'Webhook payload was missing required issue_comment fields')),
      },
    });

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-client-error-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: 'Bad Request',
        message: 'Webhook payload was missing required issue_comment fields',
      });
    } finally {
      await app.close();
    }
  });

  it('keeps review pipeline failures as 500 responses', async () => {
    const body = createWebhookBody('typed-server-error-sha');
    const env = makeTestEnv();
    const app = await buildApp({
      env,
      githubWebhookHandler: {
        handleDelivery: vi.fn().mockRejectedValue(new ReviewRunnerError('GITHUB_PR_CONTEXT_FAILED', 'Failed to build the GitHub review request')),
      },
    });

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-server-error-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({
        error: 'Internal Server Error',
        message: 'Failed to build the GitHub review request',
      });
    } finally {
      await app.close();
    }
  });

  it('runs the composed review loop, updates stable publication surfaces across reruns, and persists final state', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const publisherClient = {
      createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      listIssueComments: vi.fn().mockResolvedValue([]),
      createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockImplementation(() => ({
        getPullRequest: vi.fn().mockImplementation(async ({ pullRequestNumber }: { pullRequestNumber: number }) => ({
          title: `PR ${pullRequestNumber}`,
          body: 'Review loop integration fixture.',
          headSha: installationClientFactory.createInstallationClient.mock.calls.length === 1 ? 'abc123def456' : 'def789ghi000',
        })),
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
      })),
    };
    const reviewEngine = {
      review: vi
        .fn()
        .mockResolvedValueOnce({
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
        })
        .mockResolvedValueOnce({
          outcome: 'neutral',
          summary: 'No actionable issues found.',
          findings: [],
        }),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory,
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(publisherClient),
      },
      reviewEngine,
    });
    runtimes.push(runtime);

    const firstBody = createWebhookBody('abc123def456');
    const secondBody = createWebhookBody('def789ghi000');

    const firstResponse = await runtime.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-opened-001',
        'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, firstBody),
      },
      payload: firstBody,
    });
    const secondResponse = await runtime.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-opened-002',
        'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, secondBody),
      },
      payload: secondBody,
    });

    expect(firstResponse.statusCode).toBe(202);
    expect(secondResponse.statusCode).toBe(202);
    expect(runtime.store.listReviewRuns()).toEqual([
      expect.objectContaining({
        deliveryId: 'delivery-opened-002',
        headSha: 'def789ghi000',
        phase: 'reviewed',
        status: 'completed',
      }),
      expect.objectContaining({
        deliveryId: 'delivery-opened-001',
        headSha: 'abc123def456',
        phase: 'reviewed',
        status: 'completed',
      }),
    ]);
    expect(runtime.store.listReviewPublications()).toEqual([
      expect.objectContaining({
        reviewRunId: secondResponse.json().reviewRunId,
        checkRunId: 'check_1',
        summaryCommentId: 'comment_1',
      }),
      expect.objectContaining({
        reviewRunId: firstResponse.json().reviewRunId,
        checkRunId: 'check_1',
        summaryCommentId: 'comment_1',
      }),
    ]);
    expect(publisherClient.createCheckRun).toHaveBeenCalledTimes(1);
    expect(publisherClient.createIssueComment).toHaveBeenCalledTimes(1);
    expect(publisherClient.updateCheckRun).toHaveBeenCalledTimes(3);
    expect(publisherClient.updateIssueComment).toHaveBeenCalledTimes(1);
  });

  it('publishes degraded output with redacted diagnostics and stores the failed-or-partial review state', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    const publisherClient = {
      createCheckRun: vi.fn().mockResolvedValue({ id: 'check_2' }),
      updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_2' }),
      listIssueComments: vi.fn().mockResolvedValue([]),
      createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_2' }),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_2' }),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          title: 'PR 42',
          body: 'Review loop integration fixture.',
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
    };
    const reviewEngine = {
      review: vi.fn().mockResolvedValue({
        outcome: 'neutral',
        summary: 'OpenReview completed with degraded provider output.',
        findings: [],
        diagnostics: {
          provider: 'openrouter',
          model: 'openrouter/test-model',
          errorCode: 'PROVIDER_RESPONSE_INVALID',
          message: 'Provider returned malformed review output',
          warnings: ['OpenRouter response was not valid ReviewResult JSON'],
        },
      }),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory,
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(publisherClient),
      },
      reviewEngine,
    });
    runtimes.push(runtime);

    const body = createWebhookBody('abc123def456');
    const response = await runtime.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'delivery-opened-003',
        'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
      },
      payload: body,
    });

    expect(response.statusCode).toBe(202);
    expect(runtime.store.listReviewRuns()).toEqual([
      expect.objectContaining({
        deliveryId: 'delivery-opened-003',
        phase: 'reviewed',
        status: 'completed',
        reviewResult: expect.objectContaining({
          diagnostics: expect.objectContaining({
            errorCode: 'PROVIDER_RESPONSE_INVALID',
          }),
        }),
      }),
    ]);
    expect(publisherClient.createCheckRun).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'in_progress',
      }),
    );
    expect(publisherClient.updateCheckRun).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
        conclusion: 'neutral',
      }),
    );
    expect(publisherClient.createIssueComment.mock.calls[0]?.[0].body).toContain('PROVIDER_RESPONSE_INVALID');
    expect(publisherClient.createIssueComment.mock.calls[0]?.[0].body).not.toContain('or-test-secret');
  });
});
