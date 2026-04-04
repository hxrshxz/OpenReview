import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { runOpenReviewCli } from '../src/cli/main.js';
import { loadEnv } from '../src/config/env.js';
import { buildServerRuntime } from '../src/http/server.js';
import { createReviewEngine } from '../src/review/review-engine.js';
import { createGitFixtureRepo } from '../tests/support/git-fixture.js';

const execFileAsync = promisify(execFile);

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m004-s01-'));
const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3345',
  DATABASE_PATH: join(tempDir, 'openreview.sqlite'),
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
  GITHUB_API_BASE_URL: 'https://api.github.com',
  OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1/chat/completions',
  OPENROUTER_API_KEY: 'or-test-secret',
  OPENROUTER_MODEL: 'openrouter/test-model',
});

const provider = {
  name: 'memory-verify',
  model: 'memory-verify-model',
  async review({ prompt }: { prompt: { user: string } }) {
    assert.match(prompt.user, /Repo Memory:/, 'expected prompt to include repo memory');
    assert.match(prompt.user, /Selection: hit/, 'expected prompt to expose memory retrieval status');
    assert.match(prompt.user, /Architecture notes/, 'expected prompt to include selected architecture memory');
    return {
      outcome: 'success' as const,
      summary: 'Found one high-risk issue in the webhook path.',
      findings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 2,
          severity: 'high' as const,
          title: 'Signature validation can be bypassed',
          body: 'The raw body must be part of the signature verification input.',
        },
      ],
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
            title: 'Verify M004/S01 fixture pull request',
            body: 'Review-memory verification fixture.',
            headSha: 'abc123def456',
          };
        },
        async listPullRequestFiles() {
          return [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }];
        },
        async getPullRequestDiff() {
          return '@@ -1,2 +1,4 @@\n- verify(signature)\n+ verifySignature(signature, rawBody)\n';
        },
        async getRepositoryContent({ path }: { path: string }) {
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
        async createReviewComment() { return { id: 'review_comment_1' }; },
      };
    },
  },
  reviewEngine: createReviewEngine(provider),
});

const repo = await createGitFixtureRepo('staged');

try {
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
      'x-github-delivery': 'delivery-m004-s01-001',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, webhookBody),
    },
    payload: webhookBody,
  });
  assert.equal(response.statusCode, 202, 'expected hosted review to succeed');
  assert.ok(runtime.store.listReviewRuns()[0]?.reviewRequest?.memoryContext, 'expected hosted run to persist memory context');

  const memoryInspect = await execFileAsync('npx', ['tsx', 'scripts/inspect-memory.ts', '--cwd', repo.cwd, '--target', 'staged'], {
    cwd: process.cwd(),
    env: process.env,
  });
  assert.match(memoryInspect.stdout, /README\.md/, 'expected inspect-memory to include README');
  assert.match(memoryInspect.stdout, /package\.json/, 'expected inspect-memory to include package manifest');

  const cliResult = await runOpenReviewCli(['--staged', '--cwd', repo.cwd], {
    reviewEngine: createReviewEngine(provider),
  });
  assert.equal(cliResult.exitCode, 0, 'expected CLI review to succeed');

  process.stdout.write('M004/S01 verification passed: bounded repo memory is attached to hosted and CLI review flows and remains inspectable.\n');
} finally {
  await runtime.close();
  await repo.cleanup();
  await rm(tempDir, { recursive: true, force: true });
}
