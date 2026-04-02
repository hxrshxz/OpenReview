import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { loadEnv } from '../src/config/env.js';
import { buildServerRuntime } from '../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../src/review/review-engine.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function createWebhookBody(headSha: string, deliveryId: string): {
  deliveryId: string;
  body: string;
} {
  return {
    deliveryId,
    body: JSON.stringify({
      action: 'opened',
      installation: { id: 7 },
      number: 42,
      pull_request: {
        number: 42,
        head: { sha: headSha },
      },
      repository: { full_name: 'octo-org/openreview-fixtures' },
    }),
  };
}

const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3000',
  DATABASE_PATH: ':memory:',
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
  OPENROUTER_API_KEY: 'or-test-secret',
  OPENROUTER_MODEL: 'openrouter/test-model',
});

const publisherClient = {
  createCheckRun: async () => ({ id: 'check_1' }),
  updateCheckRun: async () => ({ id: 'check_1' }),
  listIssueComments: async () => [],
  createIssueComment: async () => ({ id: 'comment_1' }),
  updateIssueComment: async () => ({ id: 'comment_1' }),
};

let callIndex = 0;
const installationClientFactory = {
  createInstallationClient() {
    callIndex += 1;
    const headSha = callIndex === 1 ? 'abc123def456' : 'def789ghi000';

    return {
      async getPullRequest() {
        return {
          title: 'Verify S01 fixture pull request',
          body: 'Fixture replay for composed runtime verification.',
          headSha,
        };
      },
      async listPullRequestFiles() {
        return [
          {
            path: 'src/github/webhook-handler.ts',
            additions: 4,
            deletions: 1,
          },
        ];
      },
      async getPullRequestDiff() {
        return '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n';
      },
    };
  },
};

const reviewEngine: ReviewEngine = {
  async review(request: unknown): Promise<ReviewResult> {
    const headSha = (request as { headSha: string }).headSha;

    if (headSha === 'abc123def456') {
      return {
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
      };
    }

    return {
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
    };
  },
};

const runtime = await buildServerRuntime({
  env,
  installationClientFactory,
  publisherClientFactory: {
    createInstallationClient() {
      return publisherClient;
    },
  },
  reviewEngine,
});

try {
  const firstFixture = createWebhookBody('abc123def456', 'delivery-opened-001');
  const secondFixture = createWebhookBody('def789ghi000', 'delivery-opened-002');

  const firstResponse = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': firstFixture.deliveryId,
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, firstFixture.body),
    },
    payload: firstFixture.body,
  });
  const secondResponse = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': secondFixture.deliveryId,
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, secondFixture.body),
    },
    payload: secondFixture.body,
  });

  assert.equal(firstResponse.statusCode, 202, 'first fixture should be accepted');
  assert.equal(secondResponse.statusCode, 202, 'second fixture should be accepted');

  const deliveries = runtime.store.listWebhookDeliveries();
  const runs = runtime.store.listReviewRuns();
  const publications = runtime.store.listReviewPublications();

  assert.equal(deliveries.length, 2, 'expected two persisted webhook deliveries');
  assert.equal(runs.length, 2, 'expected two persisted review runs');
  assert.equal(publications.length, 2, 'expected one publication record per run');
  assert.ok(runs.every((run) => run.phase === 'reviewed'), 'expected every run to finish in reviewed phase');
  assert.equal(publications[0]?.checkRunId, 'check_1', 'expected stable check run id');
  assert.equal(publications[1]?.checkRunId, 'check_1', 'expected rerun to reuse check run id');
  assert.equal(publications[0]?.summaryCommentId, 'comment_1', 'expected sticky summary comment id');
  assert.equal(publications[1]?.summaryCommentId, 'comment_1', 'expected rerun to reuse sticky summary comment id');
  assert.equal(runs[1]?.reviewResult?.diagnostics?.errorCode, 'PROVIDER_RESPONSE_INVALID', 'expected degraded diagnostics to persist');

  process.stdout.write('S01 verification passed: composed runtime accepted signed fixtures and persisted stable publication state.\n');
} finally {
  await runtime.close();
}
