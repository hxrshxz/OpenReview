import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { buildServerRuntime } from '../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../src/review/review-engine.js';
import { loadEnv } from '../src/config/env.js';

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

const reviewEngine: ReviewEngine = {
  async review(): Promise<ReviewResult> {
    return {
      outcome: 'success',
      summary: 'Focused rerun verify fixture.',
      findings: [],
    };
  },
};

const runtime = await buildServerRuntime({
  env,
  installationClientFactory: {
    createInstallationClient() {
      return {
        async getPullRequest() {
          return {
            title: 'Focused rerun verify fixture',
            body: 'Focused command proof.',
            headSha: 'abc123def456',
          };
        },
        async listPullRequestFiles() {
          return [
            { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
            { path: 'src/review/prompt.ts', additions: 5, deletions: 1 },
          ];
        },
        async getPullRequestDiff() {
          return 'diff --git a/src/review/prompt.ts b/src/review/prompt.ts\n@@ -1 +1 @@\n-a\n+b\n';
        },
        async getRepositoryContent() {
          return ['instructions: Focus on auth.', 'paths:', '  include:', '    - src/github/**'].join('\n');
        },
      };
    },
  },
  publisherClientFactory: {
    createInstallationClient() {
      return {
        async createCheckRun() { return { id: 'check_1' }; },
        async updateCheckRun() { return { id: 'check_1' }; },
        async listIssueComments() { return []; },
        async createIssueComment() { return { id: 'comment_1' }; },
        async updateIssueComment() { return { id: 'comment_1' }; },
        async createReviewComment() { return { id: 'inline_1' }; },
        async deleteReviewComment() { return; },
      };
    },
  },
  reviewEngine,
});

try {
  const body = JSON.stringify({
    action: 'created',
    installation: { id: 7 },
    repository: { full_name: 'octo-org/openreview-fixtures' },
    issue: {
      number: 42,
      pull_request: { url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42' },
    },
    comment: {
      body: '/openreview review path src/review/**',
    },
  });

  const response = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'issue_comment',
      'x-github-delivery': 'delivery-m002-s02-verify-001',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
    },
    payload: body,
  });

  assert.equal(response.statusCode, 202, 'focused rerun command should be accepted');
  const runs = runtime.store.listReviewRuns();
  assert.equal(runs.length, 1, 'expected one focused rerun review run');
  assert.deepEqual(runs[0]?.reviewRequest?.reviewPolicy?.paths?.include, ['src/review/**']);
  process.stdout.write('M002/S02 verification passed: focused commands override effective scope through the shared runtime path.\n');
} finally {
  await runtime.close();
}
