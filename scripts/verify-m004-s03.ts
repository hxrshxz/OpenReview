import assert from 'node:assert/strict';

import { loadEnv } from '../src/config/env.js';
import { startServer } from '../src/http/server.js';
import { createReviewStateStore } from '../src/storage/sqlite.js';

const env = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  PORT: '3347',
  DATABASE_PATH: ':memory:',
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

const store = createReviewStateStore({ databasePath: ':memory:' });
seedRuns(store);
const runtime = await startServer({ env, store });

try {
  const html = await fetch(`http://127.0.0.1:${env.PORT}/admin`);
  assert.equal(html.status, 200, 'expected /admin to respond successfully');
  const htmlText = await html.text();
  assert.match(htmlText, /OpenReview Admin/, 'expected admin page title');
  assert.match(htmlText, /memory: hit/, 'expected admin page to show hit state');
  assert.match(htmlText, /memory: stale/, 'expected admin page to show stale state');
  assert.doesNotMatch(htmlText, /anthropic-test-secret|BEGIN PRIVATE KEY/, 'expected admin page to stay redacted');

  const overview = await fetch(`http://127.0.0.1:${env.PORT}/admin/api/overview`);
  assert.equal(overview.status, 200, 'expected /admin/api/overview to respond successfully');
  const payload = await overview.json() as {
    readiness: { status: string };
    config: { provider: { selected: string } };
    recentRuns: Array<{ memorySelectionStatus?: string; errorCode?: string }>;
  };
  assert.equal(payload.readiness.status, 'ready');
  assert.equal(payload.config.provider.selected, 'anthropic');
  assert.ok(payload.recentRuns.some((run) => run.memorySelectionStatus === 'hit'));
  assert.ok(payload.recentRuns.some((run) => run.memorySelectionStatus === 'stale' && run.errorCode === 'PROVIDER_REQUEST_FAILED'));

  process.stdout.write('M004/S03 verification passed: the shared-runtime admin dashboard exposes runtime status, recent runs, and memory diagnostics through HTML and JSON surfaces.\n');
} finally {
  await runtime.close();
  store.close();
}

function seedRuns(store: ReturnType<typeof createReviewStateStore>): void {
  store.createWebhookDelivery({
    deliveryId: 'delivery-admin-001',
    eventName: 'pull_request',
    action: 'opened',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: 'abc123def456',
    installationId: 7,
  });
  const successRun = store.createReviewRun({
    deliveryId: 'delivery-admin-001',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: 'abc123def456',
    installationId: 7,
    phase: 'collecting_context',
    status: 'in_progress',
  });
  store.updateReviewRunContext(successRun.id, {
    phase: 'reviewed',
    status: 'completed',
    reviewRequest: {
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      title: 'PR 42',
      body: 'dashboard fixture',
      diff: '@@ -1,2 +1,4 @@\n+ verifySignature(signature, rawBody)\n',
      memoryContext: {
        repository: 'octo-org/openreview-fixtures',
        headSha: 'abc123def456',
        generatedAt: '2026-04-03T00:00:00.000Z',
        summary: 'Repo memory synthesized from docs/architecture.md.',
        sources: [
          {
            path: 'docs/architecture.md',
            title: 'Architecture notes',
            excerpt: 'Webhook signature validation must always use the raw request body.',
          },
        ],
        selectedSources: [
          {
            path: 'docs/architecture.md',
            title: 'Architecture notes',
            excerpt: 'Webhook signature validation must always use the raw request body.',
          },
        ],
        diagnostics: {
          candidateCount: 5,
          sourceCount: 1,
          selectionStatus: 'hit',
          selectedSourceCount: 1,
          selectedPaths: ['docs/architecture.md'],
          reason: 'Selected by deterministic keyword overlap with the current review context.',
          activeHeadSha: 'abc123def456',
        },
      },
    },
  });
  store.updateReviewRunResult(successRun.id, {
    phase: 'reviewed',
    status: 'completed',
    reviewResult: {
      outcome: 'success',
      summary: 'Found one issue.',
      findings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 2,
          severity: 'high',
          title: 'Signature validation can be bypassed',
          body: 'The raw body must be part of the signature verification input.',
        },
      ],
      diagnostics: {
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
      },
    },
  });

  store.createWebhookDelivery({
    deliveryId: 'delivery-admin-002',
    eventName: 'pull_request',
    action: 'synchronize',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: 'def789ghi000',
    installationId: 7,
  });
  const staleRun = store.createReviewRun({
    deliveryId: 'delivery-admin-002',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: 'def789ghi000',
    installationId: 7,
    phase: 'collecting_context',
    status: 'in_progress',
  });
  store.updateReviewRunContext(staleRun.id, {
    phase: 'reviewed',
    status: 'completed',
    reviewRequest: {
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'def789ghi000',
      title: 'PR 42',
      body: 'dashboard fixture',
      diff: '@@ -1,2 +1,4 @@\n+ verifySignature(signature, rawBody)\n',
      memoryContext: {
        repository: 'octo-org/openreview-fixtures',
        headSha: 'abc123def456',
        generatedAt: '2026-04-03T00:00:00.000Z',
        summary: 'Repo memory synthesized from docs/architecture.md.',
        sources: [
          {
            path: 'docs/architecture.md',
            title: 'Architecture notes',
            excerpt: 'Webhook signature validation must always use the raw request body.',
          },
        ],
        selectedSources: [],
        diagnostics: {
          candidateCount: 5,
          sourceCount: 1,
          selectionStatus: 'stale',
          selectedSourceCount: 0,
          selectedPaths: [],
          reason: 'Memory head SHA does not match the active review head SHA.',
          activeHeadSha: 'def789ghi000',
        },
      },
    },
  });
  store.updateReviewRunResult(staleRun.id, {
    phase: 'reviewed',
    status: 'completed',
    reviewResult: {
      outcome: 'failure',
      summary: 'OpenReview could not complete the review.',
      findings: [],
      diagnostics: {
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'Provider request failed',
      },
    },
  });
}
