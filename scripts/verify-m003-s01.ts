import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { runOpenReviewCli } from '../src/cli/main.js';
import { loadEnv } from '../src/config/env.js';
import { startServer } from '../src/http/server.js';

const execFileAsync = promisify(execFile);

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function createProviderResponse(provider: string, model: string, line: number): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              outcome: 'success',
              summary: `Found one high-risk issue through ${provider}.`,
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
        },
      ],
      usage: {
        total_tokens: 168,
      },
      provider,
      model,
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
      },
    },
  );
}

const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m003-s01-'));
const databasePath = join(tempDir, 'openreview.sqlite');
const originalFetch = globalThis.fetch;

const openRouterEnv = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3334',
  DATABASE_PATH: databasePath,
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
  OPENREVIEW_PROVIDER: 'openrouter',
  OPENROUTER_API_KEY: 'or-test-secret',
  OPENROUTER_MODEL: 'openrouter/test-model',
  OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
  OPENAI_COMPAT_API_KEY: 'sk-test-secret',
  OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
  OPENAI_COMPAT_PROVIDER_NAME: 'openai',
});

const openAICompatibleEnv = loadEnv({
  ...openRouterEnv,
  OPENREVIEW_PROVIDER: 'openai-compatible',
  PORT: '3335',
});

const cliRepo = await createGitFixtureRepo();
let runtime: Awaited<ReturnType<typeof startServer>> | undefined;

try {
  const openRouterModel = openRouterEnv.OPENROUTER_MODEL;
  const openAICompatibleModel = openAICompatibleEnv.OPENAI_COMPAT_MODEL;

  assert.ok(openRouterModel, 'expected OpenRouter model to be configured');
  assert.ok(openAICompatibleModel, 'expected OpenAI-compatible model to be configured');

  globalThis.fetch = (async () => createProviderResponse('openrouter', openRouterModel, 27)) as typeof fetch;

  runtime = await startServer({
    env: openRouterEnv,
    installationClientFactory: {
      createInstallationClient() {
        return {
          async getPullRequest() {
            return {
              title: 'Verify M003/S01 fixture pull request',
              body: 'Provider-selection verification fixture.',
              headSha: 'abc123def456',
            };
          },
          async listPullRequestFiles() {
            return [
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

  const webhookResponse = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': 'delivery-m003-s01-openrouter-001',
      'x-hub-signature-256': sign(openRouterEnv.GITHUB_WEBHOOK_SECRET, webhookBody),
    },
    payload: webhookBody,
  });
  assert.equal(webhookResponse.statusCode, 202, 'expected OpenRouter webhook delivery to be accepted');
  const runtimeRun = runtime.store.listReviewRuns()[0];
  assert.equal(runtimeRun?.reviewResult?.diagnostics?.provider, 'openrouter');
  assert.equal(runtimeRun?.reviewResult?.diagnostics?.model, openRouterModel);

  globalThis.fetch = (async () => createProviderResponse('openai', openAICompatibleModel, 2)) as typeof fetch;
  const cliResult = await runOpenReviewCli(['--staged', '--cwd', cliRepo], { env: openAICompatibleEnv });
  assert.equal(cliResult.exitCode, 0, 'expected OpenAI-compatible CLI review to succeed');
  assert.match(cliResult.stdout, /provider: openai/, 'expected CLI output to include selected provider diagnostics');
  assert.match(cliResult.stdout, /model: gpt-4.1-mini/, 'expected CLI output to include selected model diagnostics');
  assert.doesNotMatch(cliResult.stdout, /sk-test-secret|or-test-secret/, 'expected CLI output to redact secrets');

  process.stdout.write('M003/S01 verification passed: hosted and CLI flows switch providers through one shared selection contract with inspectable diagnostics.\n');
} finally {
  globalThis.fetch = originalFetch;
  await runtime?.close();
  await Promise.all([
    rm(cliRepo, { recursive: true, force: true }),
    rm(tempDir, { recursive: true, force: true }),
  ]);
}

async function createGitFixtureRepo(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'openreview-verify-m003-s01-'));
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
