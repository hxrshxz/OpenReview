import { afterEach, describe, expect, it } from 'vitest';

import { buildServerRuntime, type ServerRuntime } from '../../src/http/server.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';
import { makeTestEnv } from '../support/env.js';

const adminHeaders = { authorization: `Bearer test-admin-token` };

describe('M004 S03 admin dashboard', () => {
  const runtimes: ServerRuntime[] = [];
  const stores: ReviewStateStore[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      await runtimes.pop()?.close();
    }

    while (stores.length > 0) {
      stores.pop()?.close();
    }
  });

  it('serves a read-only admin surface backed by shared runtime and run-state inspection data', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:', OPENREVIEW_PROVIDER: 'anthropic' });
    const store = createReviewStateStore({ databasePath: ':memory:' });
    stores.push(store);
    seedRuns(store);

    const runtime = await buildServerRuntime({ env, store });
    runtimes.push(runtime);

    const html = await runtime.app.inject({ method: 'GET', url: '/admin', headers: adminHeaders });
    expect(html.statusCode).toBe(200);
    expect(html.body).toContain('OpenReview Admin');
    expect(html.body).toContain('provider:');
    expect(html.body).toContain('memory: hit');
    expect(html.body).toContain('memory: stale');
    expect(html.body).not.toContain('anthropic-test-secret');
    expect(html.body).not.toContain('BEGIN PRIVATE KEY');

    const overview = await runtime.app.inject({ method: 'GET', url: '/admin/api/overview', headers: adminHeaders });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toEqual(
      expect.objectContaining({
        readiness: expect.objectContaining({
          status: 'ready',
        }),
        config: expect.objectContaining({
          provider: expect.objectContaining({
            selected: 'anthropic',
          }),
        }),
        recentRuns: expect.arrayContaining([
          expect.objectContaining({
            repository: 'octo-org/openreview-fixtures',
            outcome: 'success',
            memorySelectionStatus: 'hit',
          }),
          expect.objectContaining({
            repository: 'octo-org/openreview-fixtures',
            outcome: 'failure',
            errorCode: 'PROVIDER_REQUEST_FAILED',
            memorySelectionStatus: 'stale',
          }),
        ]),
      }),
    );
  });
});

function seedRuns(store: ReviewStateStore): void {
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
