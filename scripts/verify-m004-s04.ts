import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { runOpenReviewCli } from '../src/cli/main.js';
import { loadEnv } from '../src/config/env.js';
import { startServer } from '../src/http/server.js';
import { createReviewEngine } from '../src/review/review-engine.js';
import { createGitFixtureRepo } from '../tests/support/git-fixture.js';

const execFileAsync = promisify(execFile);

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m004-s04-'));
const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3351',
  DATABASE_PATH: join(tempDir, 'openreview.sqlite'),
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
  GITHUB_API_BASE_URL: 'https://api.github.com',
  OPENREVIEW_PROVIDER: 'anthropic',
  ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
  ANTHROPIC_API_KEY: 'anthropic-test-secret',
  ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
  ANTHROPIC_VERSION: '2023-06-01',
  OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1/chat/completions',
  OPENROUTER_API_KEY: 'or-test-secret',
  OPENROUTER_MODEL: 'openrouter/test-model',
  OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
  OPENAI_COMPAT_API_KEY: 'sk-test-secret',
  OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
  OPENAI_COMPAT_PROVIDER_NAME: 'openai',
});

const provider = {
  name: 'assembly-verify',
  model: 'assembly-verify-model',
  async review({ prompt }: { prompt: { user: string } }) {
    if (prompt.user.includes('raw request body')) {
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
    }

    return {
      outcome: 'neutral' as const,
      summary: 'No actionable issues found.',
      findings: [],
    };
  },
};

const runtime = await startServer({
  env,
  installationClientFactory: {
    createInstallationClient() {
      return {
        async getPullRequest() {
          return {
            title: 'Verify M004/S04 fixture pull request',
            body: 'Expansion assembly verification fixture.',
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
            return JSON.stringify({ name: 'openreview-fixture-repo', scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' } });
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
      'x-github-delivery': 'delivery-m004-s04-001',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, webhookBody),
    },
    payload: webhookBody,
  });
  assert.equal(response.statusCode, 202, 'expected hosted review to succeed');

  const admin = await fetch(`http://127.0.0.1:${env.PORT}/admin`);
  assert.equal(admin.status, 200, 'expected /admin to respond successfully');
  const adminHtml = await admin.text();
  assert.match(adminHtml, /OpenReview Admin/, 'expected admin title');
  assert.match(adminHtml, /memory: hit/, 'expected memory hit to be visible in admin HTML');

  const overview = await fetch(`http://127.0.0.1:${env.PORT}/admin/api/overview`);
  assert.equal(overview.status, 200, 'expected /admin/api/overview to respond successfully');
  const overviewPayload = await overview.json() as {
    recentRuns: Array<{ memorySelectionStatus?: string; outcome?: string }>;
  };
  assert.ok(overviewPayload.recentRuns.some((run) => run.outcome === 'success' && run.memorySelectionStatus === 'hit'));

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
  assert.match(inspectRuns.stdout, /"selectionStatus": "hit"/, 'expected inspect-runs to show retrieval hit');
  assert.match(inspectRuns.stdout, /"runSummaries"/, 'expected inspect-runs to show aligned summaries');

  const inspectMemory = await execFileAsync('npx', ['tsx', 'scripts/inspect-memory.ts', '--cwd', repo.cwd, '--target', 'staged'], {
    cwd: process.cwd(),
    env: process.env,
  });
  assert.match(inspectMemory.stdout, /"selectionStatus": "hit"/, 'expected inspect-memory to show retrieval hit');

  const cliResult = await runOpenReviewCli(['--staged', '--cwd', repo.cwd], {
    reviewEngine: createReviewEngine(provider),
  });
  assert.equal(cliResult.exitCode, 0, 'expected CLI review to succeed');
  assert.match(cliResult.stdout, /selection: hit/, 'expected CLI output to show retrieval hit');

  process.stdout.write('M004/S04 verification passed: hosted memory-backed review, admin inspection, persisted state, and CLI parity all work together.\n');
} finally {
  await runtime.close();
  await repo.cleanup();
  await rm(tempDir, { recursive: true, force: true });
}
