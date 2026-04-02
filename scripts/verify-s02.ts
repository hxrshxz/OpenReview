import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { loadEnv } from '../src/config/env.js';
import { buildServerRuntime } from '../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../src/review/review-engine.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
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
  async createCheckRun() { return { id: 'check_1' }; },
  async updateCheckRun() { return { id: 'check_1' }; },
  async listIssueComments() { return []; },
  async createIssueComment() { return { id: 'comment_1' }; },
  async updateIssueComment() { return { id: 'comment_1' }; },
  async createReviewComment() { return { id: 'review_comment_1' }; },
};

const installationClientFactory = {
  createInstallationClient() {
    return {
      async getPullRequest() {
        return {
          title: 'Verify S02 fixture pull request',
          body: 'Fixture replay for inline findings and command reruns.',
          headSha: 'abc123def456',
        };
      },
      async listPullRequestFiles() {
        return [
          { path: '.openreview.yml', additions: 8, deletions: 0 },
          { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
        ];
      },
      async getPullRequestDiff() {
        return [
          'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
          '--- a/src/github/webhook-handler.ts',
          '+++ b/src/github/webhook-handler.ts',
          '@@ -24,2 +24,4 @@',
          ' const verified = verify(signature);',
          '+const accepted = verifySignature(signature, rawBody);',
          '+return accepted;',
          ' }',
        ].join('\n');
      },
      async getRepositoryContent() {
        return [
          'instructions: Focus on auth and webhook edge cases.',
          'paths:',
          '  include:',
          '    - src/github/**',
          'triggers:',
          '  automatic: true',
          '  commands: true',
          'limits:',
          '  maxFiles: 50',
          '  maxDiffLines: 1200',
        ].join('\n');
      },
    };
  },
};

const reviewEngine: ReviewEngine = {
  async review(): Promise<ReviewResult> {
    return {
      outcome: 'success',
      summary: 'Found one high-risk issue in the webhook path.',
      findings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 25,
          severity: 'high',
          title: 'Signature validation can be bypassed',
          body: 'The raw body must be part of the signature verification input.',
        },
      ],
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
  const pullRequestBody = JSON.stringify({
    action: 'opened',
    installation: { id: 7 },
    number: 42,
    pull_request: {
      number: 42,
      head: { sha: 'abc123def456' },
    },
    repository: { full_name: 'octo-org/openreview-fixtures' },
  });
  const commandBody = JSON.stringify({
    action: 'created',
    installation: { id: 7 },
    repository: { full_name: 'octo-org/openreview-fixtures' },
    issue: {
      number: 42,
      pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
    },
    comment: {
      body: '/openreview rerun',
    },
  });

  const firstResponse = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': 'delivery-opened-s02-001',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, pullRequestBody),
    },
    payload: pullRequestBody,
  });
  const secondResponse = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'issue_comment',
      'x-github-delivery': 'delivery-command-s02-002',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, commandBody),
    },
    payload: commandBody,
  });

  assert.equal(firstResponse.statusCode, 202, 'pull_request fixture should be accepted');
  assert.equal(secondResponse.statusCode, 202, 'issue_comment command fixture should be accepted');

  const runs = runtime.store.listReviewRuns();
  const publications = runtime.store.listReviewPublications();

  assert.equal(runs.length, 2, 'expected automatic run plus command rerun');
  assert.equal(publications.length, 2, 'expected one publication record per run');
  assert.equal(publications[0]?.checkRunId, 'check_1', 'expected stable check run id');
  assert.equal(publications[1]?.checkRunId, 'check_1', 'expected command rerun to reuse check run id');
  assert.equal(publications[0]?.summaryCommentId, 'comment_1', 'expected sticky summary comment id');
  assert.equal(publications[1]?.summaryCommentId, 'comment_1', 'expected command rerun to reuse sticky summary comment id');
  assert.deepEqual(publications[0]?.inlineCommentIds, ['review_comment_1'], 'expected inline comment ids to persist');
  assert.ok(runs[0]?.reviewRequest?.reviewPolicy?.instructions, 'expected repo policy to shape the request');

  process.stdout.write('S02 verification passed: repo-aware inline publication and command reruns work through the composed runtime.\n');
} finally {
  await runtime.close();
}
