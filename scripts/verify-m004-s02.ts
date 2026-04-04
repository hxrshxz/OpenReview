import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { runOpenReviewCli } from '../src/cli/main.js';
import { buildLocalReviewRequest } from '../src/cli/local-review-request.js';
import { loadEnv } from '../src/config/env.js';
import { buildGitHubReviewRequest } from '../src/github/review-request.js';
import { buildServerRuntime } from '../src/http/server.js';
import { createReviewEngine } from '../src/review/review-engine.js';
import { selectReviewMemoryContext } from '../src/review/review-memory-retrieval.js';
import { createGitFixtureRepo } from '../tests/support/git-fixture.js';

const execFileAsync = promisify(execFile);

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3346',
  DATABASE_PATH: ':memory:',
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'webhook-secret',
  GITHUB_API_BASE_URL: 'https://api.github.com',
  OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1/chat/completions',
  OPENROUTER_API_KEY: 'or-test-secret',
  OPENROUTER_MODEL: 'openrouter/test-model',
});

const provider = {
  name: 'usefulness-verify',
  model: 'usefulness-verify-model',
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

const installationClient = {
  async getPullRequest() {
    return {
      title: 'Verify M004/S02 fixture pull request',
      body: 'Memory usefulness verification fixture.',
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

const reviewEngine = createReviewEngine(provider);
const hitRepo = await createGitFixtureRepo('staged');
const missRepo = await createGitFixtureRepo('branch');
const runtime = await buildServerRuntime({
  env,
  installationClientFactory: {
    createInstallationClient() {
      return installationClient;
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

try {
  const hostedRequest = await buildGitHubReviewRequest({
    client: installationClient,
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    expectedHeadSha: 'abc123def456',
  });
  assert.equal(hostedRequest.memoryContext?.diagnostics?.selectionStatus, 'hit');

  const baselineHosted = await reviewEngine.review({
    ...hostedRequest,
    memoryContext: undefined,
  });
  assert.equal(baselineHosted.outcome, 'neutral', 'expected hosted baseline without memory to stay neutral');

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

  const hostedResponse = await runtime.app.inject({
    method: 'POST',
    url: '/webhooks/github',
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'pull_request',
      'x-github-delivery': 'delivery-m004-s02-001',
      'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, webhookBody),
    },
    payload: webhookBody,
  });
  assert.equal(hostedResponse.statusCode, 202, 'expected hosted memory-backed review to succeed');
  assert.equal(runtime.store.listReviewRuns()[0]?.reviewResult?.outcome, 'success');

  const inspectRuns = JSON.stringify({ reviewRuns: runtime.store.listReviewRuns() }, null, 2);
  assert.match(inspectRuns, /"selectionStatus": "hit"/, 'expected hosted inspection to show retrieval hit');
  assert.match(inspectRuns, /docs\/architecture\.md/, 'expected hosted inspection to name the selected source');

  const hitCliRequest = await buildLocalReviewRequest({ target: { mode: 'staged' }, cwd: hitRepo.cwd });
  assert.equal(hitCliRequest.memoryContext?.diagnostics?.selectionStatus, 'hit');
  const baselineCli = await reviewEngine.review({
    ...hitCliRequest,
    memoryContext: undefined,
  });
  assert.equal(baselineCli.outcome, 'neutral', 'expected CLI baseline without memory to stay neutral');

  const hitCliResult = await runOpenReviewCli(['--staged', '--cwd', hitRepo.cwd], { reviewEngine });
  assert.equal(hitCliResult.exitCode, 0, 'expected CLI memory-backed review to succeed');
  assert.match(hitCliResult.stdout, /selection: hit/, 'expected CLI output to expose retrieval hit');

  await mkdir(join(missRepo.cwd, 'src/cli'), { recursive: true });
  await writeFile(join(missRepo.cwd, 'src/cli/output-renderer.ts'), 'export const renderOutput = () => "initial";\n');
  await execFileAsync('git', ['add', 'src/cli/output-renderer.ts'], { cwd: missRepo.cwd });
  await execFileAsync('git', ['commit', '-m', 'add cli output renderer'], { cwd: missRepo.cwd });
  await writeFile(join(missRepo.cwd, 'src/cli/output-renderer.ts'), 'export const renderOutput = () => "changed";\n');

  const missInspect = await execFileAsync('npx', ['tsx', 'scripts/inspect-memory.ts', '--cwd', missRepo.cwd, '--target', 'worktree'], {
    cwd: process.cwd(),
    env: process.env,
  });
  assert.match(missInspect.stdout, /"selectionStatus": "miss"/, 'expected inspect-memory to expose retrieval miss');

  const staleMemory = hostedRequest.memoryContext ? selectReviewMemoryContext({
    memoryContext: hostedRequest.memoryContext,
    activeHeadSha: 'stale-head-sha',
    ...(hostedRequest.files ? { files: hostedRequest.files } : {}),
    diff: hostedRequest.diff,
  }) : null;
  assert.equal(staleMemory?.diagnostics?.selectionStatus, 'stale');

  process.stdout.write('M004/S02 verification passed: repo memory changes review behavior only when the right bounded context is retrieved, and hit/miss/stale diagnostics remain inspectable.\n');
} finally {
  await runtime.close();
  await hitRepo.cleanup();
  await missRepo.cleanup();
}
