import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { loadEnv } from '../src/config/env.js';
import { startServer } from '../src/http/server.js';
import { runOpenReviewCli } from '../src/cli/main.js';
import type { ReviewEngine, ReviewResult } from '../src/review/review-engine.js';

const execFileAsync = promisify(execFile);

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m001-'));
const databasePath = join(tempDir, 'openreview.sqlite');
const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3333',
  DATABASE_PATH: databasePath,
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

const runtime = await startServer({
  env,
  installationClientFactory: {
    createInstallationClient() {
      return {
        async getPullRequest() {
          return {
            title: 'Verify M001 fixture pull request',
            body: 'Final milestone proof fixture.',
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
  reviewEngine,
});

const cliRepo = await createGitFixtureRepo('staged');

try {
  const health = await fetch(`http://127.0.0.1:${env.PORT}/healthz`);
  assert.equal(health.status, 200, 'expected /healthz to respond successfully');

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

  const webhookResponse = await fetch(`http://127.0.0.1:${env.PORT}/webhooks/github`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': 'delivery-opened-m001-001',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, webhookBody),
    },
    body: webhookBody,
  });
  assert.equal(webhookResponse.status, 202, 'expected webhook delivery to be accepted');

  const inspect = await execFileAsync('npx', ['tsx', 'scripts/inspect-runs.ts'], {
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
      OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
      OPENROUTER_MODEL: env.OPENROUTER_MODEL,
    },
  });
  const inspected = JSON.parse(inspect.stdout) as {
    deliveries: Array<unknown>;
    reviewRuns: Array<unknown>;
    publications: Array<unknown>;
  };
  assert.equal(inspected.deliveries.length, 1, 'expected one persisted webhook delivery');
  assert.equal(inspected.reviewRuns.length, 1, 'expected one persisted review run');
  assert.equal(inspected.publications.length, 1, 'expected one persisted publication row');

  const cliResult = await runOpenReviewCli(['--staged', '--cwd', cliRepo], { reviewEngine });
  assert.equal(cliResult.exitCode, 0, 'expected local CLI review to succeed');
  assert.match(cliResult.stdout, /OpenReview/, 'expected local CLI output to render findings');

  process.stdout.write('M001 verification passed: self-host runtime, hosted webhook loop, inspection surfaces, and local CLI parity all work together.\n');
} finally {
  await runtime.close();
  await Promise.all([
    rm(cliRepo, { recursive: true, force: true }),
    rm(tempDir, { recursive: true, force: true }),
  ]);
}

async function createGitFixtureRepo(mode: 'staged' | 'worktree' | 'branch'): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'openreview-verify-m001-'));
  await mkdir(join(cwd, 'src/github'), { recursive: true });
  await writeFile(join(cwd, '.openreview.yml'), [
    'instructions: Focus on auth and webhook edge cases.',
    'paths:',
    '  include:',
    '    - src/github/**',
    'limits:',
    '  maxFiles: 50',
    '  maxDiffLines: 1200',
    '',
  ].join('\n'));
  await writeFile(join(cwd, 'src/github/webhook-handler.ts'), [
    'export function verifySignature(signature: string, rawBody: string) {',
    '  return signature === rawBody;',
    '}',
    '',
  ].join('\n'));

  await git(cwd, ['init', '-b', 'main']);
  await git(cwd, ['config', 'user.email', 'test@example.com']);
  await git(cwd, ['config', 'user.name', 'OpenReview Test']);
  await git(cwd, ['add', '.']);
  await git(cwd, ['commit', '-m', 'initial']);

  if (mode === 'staged') {
    await writeFile(join(cwd, 'src/github/webhook-handler.ts'), [
      'export function verifySignature(signature: string, rawBody: string) {',
      '  const accepted = signature === rawBody;',
      '  return accepted;',
      '}',
      '',
    ].join('\n'));
    await git(cwd, ['add', 'src/github/webhook-handler.ts']);
  }

  return cwd;
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, { cwd });
}
