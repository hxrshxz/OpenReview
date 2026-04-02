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

let headSha = 'abc123def456';
const runtime = await buildServerRuntime({
  env,
  installationClientFactory: {
    createInstallationClient() {
      return {
        async getPullRequest() {
          return {
            title: 'Lifecycle verify fixture',
            body: 'Repeated review lifecycle proof.',
            headSha,
          };
        },
        async listPullRequestFiles() {
          return [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }];
        },
        async getPullRequestDiff() {
          return 'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts\n@@ -24,2 +24,4 @@\n const verified = verify(signature);\n+const accepted = verifySignature(signature, rawBody);\n+return accepted;\n }\n';
        },
        async getRepositoryContent() {
          return null;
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
      return {
        outcome: 'success',
        summary: 'Lifecycle verify review.',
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
  } satisfies ReviewEngine,
});

try {
  const firstBody = JSON.stringify({
    action: 'opened',
    installation: { id: 7 },
    number: 42,
    pull_request: { number: 42, head: { sha: 'abc123def456' } },
    repository: { full_name: 'octo-org/openreview-fixtures' },
  });
  const secondBody = JSON.stringify({
    action: 'synchronize',
    installation: { id: 7 },
    number: 42,
    pull_request: { number: 42, head: { sha: 'def789ghi000' } },
    repository: { full_name: 'octo-org/openreview-fixtures' },
  });

  const first = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': 'delivery-m002-verify-001',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, firstBody),
    },
    payload: firstBody,
  });
  headSha = 'def789ghi000';
  const second = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': 'delivery-m002-verify-002',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, secondBody),
    },
    payload: secondBody,
  });

  assert.equal(first.statusCode, 202, 'first repeated review should be accepted');
  assert.equal(second.statusCode, 202, 'second repeated review should be accepted');
  const publications = runtime.store.listReviewPublications();
  assert.equal(publications.length, 2, 'expected one publication row per run');
  assert.equal(publications[0]?.supersededByRunId, second.json().reviewRunId, 'expected first publication to be marked superseded');
  process.stdout.write('M002/S01 verification passed: repeated review lifecycle reconciles stale inline publication cleanly.\n');
} finally {
  await runtime.close();
}
