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

let reviewCount = 0;
const runtime = await buildServerRuntime({
  env,
  installationClientFactory: {
    createInstallationClient() {
      return {
        async getPullRequest() {
          return {
            title: 'M002 final trust fixture',
            body: 'Repeated-flow diagnostics proof.',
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
  reviewEngine: {
    async review(): Promise<ReviewResult> {
      reviewCount += 1;
      if (reviewCount === 1) {
        return { outcome: 'success', summary: 'Successful review.', findings: [] };
      }
      if (reviewCount === 2) {
        return {
          outcome: 'neutral',
          summary: 'OpenReview completed with degraded provider output.',
          findings: [],
          diagnostics: {
            errorCode: 'PROVIDER_RESPONSE_INVALID',
            message: 'Provider returned malformed review output',
          },
        };
      }
      return {
        outcome: 'failure',
        summary: 'OpenReview could not complete the review.',
        findings: [],
        diagnostics: {
          errorCode: 'PROVIDER_REQUEST_FAILED',
          message: 'Provider request failed',
        },
      };
    },
  } satisfies ReviewEngine,
});

try {
  const automaticBody = JSON.stringify({
    action: 'synchronize',
    installation: { id: 7 },
    number: 42,
    pull_request: { number: 42, head: { sha: 'abc123def456' } },
    repository: { full_name: 'octo-org/openreview-fixtures' },
  });
  const rerunBody = JSON.stringify({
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
  const focusedBody = JSON.stringify({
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

  const first = await runtime.app.inject({ method: 'POST', url: '/webhooks/github', headers: { 'content-type': 'application/json', 'x-github-event': 'pull_request', 'x-github-delivery': 'delivery-m002-final-001', 'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, automaticBody) }, payload: automaticBody });
  const second = await runtime.app.inject({ method: 'POST', url: '/webhooks/github', headers: { 'content-type': 'application/json', 'x-github-event': 'issue_comment', 'x-github-delivery': 'delivery-m002-final-002', 'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, rerunBody) }, payload: rerunBody });
  const third = await runtime.app.inject({ method: 'POST', url: '/webhooks/github', headers: { 'content-type': 'application/json', 'x-github-event': 'issue_comment', 'x-github-delivery': 'delivery-m002-final-003', 'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, focusedBody) }, payload: focusedBody });

  assert.equal(first.statusCode, 202);
  assert.equal(second.statusCode, 202);
  assert.equal(third.statusCode, 202);
  assert.deepEqual(runtime.store.listReviewRuns().map((run) => run.reviewResult?.outcome), ['success', 'neutral', 'failure']);
  process.stdout.write('M002 verification passed: repeated lifecycle, focused controls, and trust diagnostics remain inspectable across repeated PR flows.\n');
} finally {
  await runtime.close();
}
