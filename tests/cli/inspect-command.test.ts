import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '../../src/cli/program.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';
import { makeTestEnv } from '../support/env.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';

describe('inspect CLI command', () => {
  const fixtures: GitFixtureRepo[] = [];
  const stores: ReviewStateStore[] = [];

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }

    while (stores.length > 0) {
      stores.pop()?.close();
    }
  });

  it('shows inspect command help with subcommands', async () => {
    const result = await runCli(['inspect', '--help']);

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('config'),
        stderr: '',
      }),
    );
    expect(result.stdout).toContain('memory');
    expect(result.stdout).toContain('runs');
  });

  it('shows inspect memory help', async () => {
    const result = await runCli(['inspect', 'memory', '--help']);

    expect(result).toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('--target'),
        stderr: '',
      }),
    );
    expect(result.stdout).toContain('openreview inspect memory [options]');
    expect(result.stdout).not.toContain('<command>');
    expect(result.stdout).toContain('--cwd');
    expect(result.stdout).toContain('--base-ref');
  });

  it('returns the same config JSON shape as the legacy inspect script', async () => {
    const result = await runCli(['inspect', 'config'], {
      env: makeTestEnv({ OPENREVIEW_PROVIDER: 'anthropic' }),
    });

    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);

    const payload = JSON.parse(result.stdout);
    expect(payload).toEqual(
      expect.objectContaining({
        service: 'openreview',
        environment: 'test',
        logLevel: 'silent',
        port: 3000,
        storage: expect.objectContaining({
          databasePath: ':memory:',
          mode: 'memory',
        }),
        github: expect.objectContaining({
          appIdConfigured: true,
          privateKeyConfigured: true,
          webhookSecretConfigured: true,
        }),
        provider: expect.objectContaining({
          selected: 'anthropic',
          mode: 'native',
          model: 'claude-3-5-sonnet-latest',
          apiKeyConfigured: true,
        }),
      }),
    );
  });

  it('returns the same memory payload shape as the legacy inspect script for worktree target', async () => {
    const repo = await createGitFixtureRepo('worktree');
    fixtures.push(repo);

    const result = await runCli(['inspect', 'memory', '--cwd', repo.cwd, '--target', 'worktree']);

    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);

    const payload = JSON.parse(result.stdout);
    expect(payload).toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        summary: expect.any(String),
        sources: expect.any(Array),
        selectedSources: expect.any(Array),
        diagnostics: expect.objectContaining({
          selectionStatus: expect.any(String),
        }),
      }),
    );
  });

  it('returns deliveries, review runs, summaries, and publications for inspect runs', async () => {
    const store = createReviewStateStore({ databasePath: ':memory:' });
    stores.push(store);
    const reviewRunId = seedRuns(store);

    const result = await runCli(['inspect', 'runs'], {
      env: makeTestEnv({ DATABASE_PATH: ':memory:' }),
      createReviewStateStore: () => store,
    });

    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);

    const payload = JSON.parse(result.stdout);
    expect(payload).toEqual(
      expect.objectContaining({
        deliveries: expect.arrayContaining([
          expect.objectContaining({ deliveryId: 'delivery-inspect-001' }),
        ]),
        reviewRuns: expect.arrayContaining([
          expect.objectContaining({ id: reviewRunId, repository: 'octo-org/openreview-fixtures' }),
        ]),
        runSummaries: expect.arrayContaining([
          expect.objectContaining({ id: reviewRunId, outcome: 'success' }),
        ]),
        publications: expect.arrayContaining([
          expect.objectContaining({ reviewRunId }),
        ]),
      }),
    );
  });
});

function seedRuns(store: ReviewStateStore): string {
  store.createWebhookDelivery({
    deliveryId: 'delivery-inspect-001',
    eventName: 'pull_request',
    action: 'opened',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: 'abc123def456',
    installationId: 7,
  });
  const run = store.createReviewRun({
    deliveryId: 'delivery-inspect-001',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: 'abc123def456',
    installationId: 7,
    phase: 'collecting_context',
    status: 'in_progress',
  });
  store.updateReviewRunContext(run.id, {
    phase: 'reviewed',
    status: 'completed',
    reviewRequest: {
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      title: 'PR 42',
      body: 'inspect fixture',
      diff: '@@ -1,2 +1,4 @@\n+ verifySignature(signature, rawBody)\n',
    },
  });
  store.updateReviewRunResult(run.id, {
    phase: 'reviewed',
    status: 'completed',
    reviewResult: {
      outcome: 'success',
      summary: 'Found one issue.',
      findings: [],
      diagnostics: {
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
      },
    },
  });
  store.upsertReviewPublication({
    reviewRunId: run.id,
    checkRunId: 'check_001',
    summaryCommentId: 'comment_001',
    inlineCommentIds: ['inline_001'],
  });

  return run.id;
}
