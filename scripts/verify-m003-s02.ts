import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { runOpenReviewCli } from '../src/cli/main.js';
import { loadEnv } from '../src/config/env.js';
import { buildServerRuntime } from '../src/http/server.js';

const execFileAsync = promisify(execFile);

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function createWebhookBody(deliveryId: string, headSha: string): { deliveryId: string; body: string } {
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

function createAnthropicSuccessResponse(model: string, line: number): Response {
  return new Response(
    JSON.stringify({
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            outcome: 'success',
            summary: `Found one high-risk issue through anthropic/${model}.`,
            findings: [
              {
                path: 'src/github/webhook-handler.ts',
                line,
                severity: 'high',
                title: 'Signature validation can be bypassed',
                body: 'The raw body must be part of the signature verification input.',
              },
            ],
          }),
        },
      ],
      usage: {
        input_tokens: 120,
        output_tokens: 40,
      },
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
      },
    },
  );
}

function createAnthropicMalformedResponse(): Response {
  return new Response(
    JSON.stringify({
      content: [
        {
          type: 'text',
          text: '```json\n{"summary":"oops"}\n```',
        },
      ],
      usage: {
        input_tokens: 90,
        output_tokens: 20,
      },
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
      },
    },
  );
}

function createAnthropicFailureResponse(): Response {
  return new Response(
    JSON.stringify({
      error: {
        type: 'authentication_error',
        message: 'invalid x-api-key: anthropic-test-secret',
      },
    }),
    {
      status: 401,
      headers: {
        'content-type': 'application/json',
      },
    },
  );
}

const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m003-s02-'));
const databasePath = join(tempDir, 'openreview.sqlite');
const originalFetch = globalThis.fetch;
const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3336',
  DATABASE_PATH: databasePath,
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
  OPENREVIEW_PROVIDER: 'anthropic',
  ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
  ANTHROPIC_API_KEY: 'anthropic-test-secret',
  ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
  ANTHROPIC_VERSION: '2023-06-01',
  OPENROUTER_API_KEY: 'or-test-secret',
  OPENROUTER_MODEL: 'openrouter/test-model',
  OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
  OPENAI_COMPAT_API_KEY: 'sk-test-secret',
  OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
  OPENAI_COMPAT_PROVIDER_NAME: 'openai',
});

const anthropicModel = env.ANTHROPIC_MODEL;
assert.ok(anthropicModel, 'expected Anthropic model to be configured');

const responseQueue = [
  createAnthropicSuccessResponse(anthropicModel, 27),
  createAnthropicMalformedResponse(),
  createAnthropicFailureResponse(),
  createAnthropicSuccessResponse(anthropicModel, 2),
];

const fetchStub: typeof fetch = async () => {
  const next = responseQueue.shift();

  if (!next) {
    throw new Error('Unexpected fetch call during verify:m003-s02');
  }

  return next;
};

globalThis.fetch = fetchStub;

const reviewHeadShas = ['abc123def456', 'def789ghi000', 'ghi111jkl222'];
let reviewHeadShaIndex = 0;

const runtime = await buildServerRuntime({
  env,
  installationClientFactory: {
    createInstallationClient() {
      return {
        async getPullRequest() {
          const headSha = reviewHeadShas[Math.min(reviewHeadShaIndex, reviewHeadShas.length - 1)] ?? reviewHeadShas[0]!;
          reviewHeadShaIndex += 1;

          return {
            title: 'Verify M003/S02 fixture pull request',
            body: 'Anthropic provider verification fixture.',
            headSha,
          };
        },
        async listPullRequestFiles() {
          return [{ path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 }];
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
});

const cliRepo = await createGitFixtureRepo();

try {
  for (const delivery of [
    createWebhookBody('delivery-m003-s02-001', reviewHeadShas[0]!),
    createWebhookBody('delivery-m003-s02-002', reviewHeadShas[1]!),
    createWebhookBody('delivery-m003-s02-003', reviewHeadShas[2]!),
  ]) {
    const response = await runtime.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': delivery.deliveryId,
        'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, delivery.body),
      },
      payload: delivery.body,
    });

    assert.equal(response.statusCode, 202, `expected ${delivery.deliveryId} to be accepted`);
  }

  const storedRuns = runtime.store.listReviewRuns();
  assert.equal(storedRuns.length, 3, 'expected three persisted Anthropic review runs');
  assert.deepEqual(storedRuns.map((run) => run.reviewResult?.outcome), ['success', 'neutral', 'failure']);
  assert.deepEqual(
    storedRuns.map((run) => run.reviewResult?.diagnostics?.errorCode ?? null),
    [null, 'PROVIDER_RESPONSE_INVALID', 'PROVIDER_REQUEST_FAILED'],
  );
  assert.ok(storedRuns.every((run) => run.reviewResult?.diagnostics?.provider === 'anthropic'));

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
      OPENREVIEW_PROVIDER: env.OPENREVIEW_PROVIDER,
      ANTHROPIC_BASE_URL: env.ANTHROPIC_BASE_URL,
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
      ANTHROPIC_MODEL: env.ANTHROPIC_MODEL,
      ANTHROPIC_VERSION: env.ANTHROPIC_VERSION,
      OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
      OPENROUTER_MODEL: env.OPENROUTER_MODEL,
      OPENAI_COMPAT_BASE_URL: env.OPENAI_COMPAT_BASE_URL,
      OPENAI_COMPAT_API_KEY: env.OPENAI_COMPAT_API_KEY,
      OPENAI_COMPAT_MODEL: env.OPENAI_COMPAT_MODEL,
      OPENAI_COMPAT_PROVIDER_NAME: env.OPENAI_COMPAT_PROVIDER_NAME,
    },
  });
  const inspected = JSON.parse(inspect.stdout) as {
    reviewRuns: Array<{ reviewResult?: { diagnostics?: { provider?: string; errorCode?: string } } }>;
  };
  assert.equal(inspected.reviewRuns.length, 3, 'expected inspect:runs to expose all Anthropic runs');
  assert.ok(inspected.reviewRuns.every((run) => run.reviewResult?.diagnostics?.provider === 'anthropic'));
  assert.doesNotMatch(inspect.stdout, /anthropic-test-secret/, 'expected inspect output to redact Anthropic secrets');

  const cliResult = await runOpenReviewCli(['--staged', '--cwd', cliRepo], { env });
  assert.equal(cliResult.exitCode, 0, 'expected Anthropic CLI review to succeed');
  assert.match(cliResult.stdout, /provider: anthropic/, 'expected CLI diagnostics to show Anthropic');
  assert.match(cliResult.stdout, /model: claude-3-5-sonnet-latest/, 'expected CLI diagnostics to show Anthropic model');
  assert.doesNotMatch(cliResult.stdout, /anthropic-test-secret/, 'expected CLI output to redact Anthropic secrets');

  process.stdout.write('M003/S02 verification passed: Anthropic runs through hosted and CLI flows with canonical success, degraded, and failure diagnostics.\n');
} finally {
  globalThis.fetch = originalFetch;
  await runtime.close();
  await Promise.all([
    rm(cliRepo, { recursive: true, force: true }),
    rm(tempDir, { recursive: true, force: true }),
  ]);
}

async function createGitFixtureRepo(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'openreview-verify-m003-s02-'));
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

  await writeFile(join(cwd, 'src/github/webhook-handler.ts'), [
    'export function verifySignature(signature: string, rawBody: string) {',
    '  const accepted = signature === rawBody;',
    '  return accepted;',
    '}',
    '',
  ].join('\n'));
  await git(cwd, ['add', 'src/github/webhook-handler.ts']);

  return cwd;
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', args, { cwd });
}
