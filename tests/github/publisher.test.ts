import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitHubPublisher } from '../../src/github/publisher.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';

function seedRun(
  store: ReviewStateStore,
  input: {
    deliveryId: string;
    headSha: string;
    runId: string;
  },
) {
  store.createWebhookDelivery({
    deliveryId: input.deliveryId,
    eventName: 'pull_request',
    action: 'opened',
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: input.headSha,
    installationId: 7,
  });

  return store.createReviewRun({
    id: input.runId,
    deliveryId: input.deliveryId,
    repository: 'octo-org/openreview-fixtures',
    pullRequestNumber: 42,
    headSha: input.headSha,
    installationId: 7,
    phase: 'queued',
    status: 'queued',
  });
}

function createPublisherClient() {
  return {
    createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
    updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
    listIssueComments: vi.fn().mockResolvedValue([]),
    createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
    updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
  };
}

describe('github publisher contracts', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('creates an in-progress check run, completes it, and writes one sticky summary comment', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const run = seedRun(store, {
      deliveryId: 'delivery-opened-001',
      headSha: 'abc123def456',
      runId: 'run_opened_001',
    });
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    await publisher.publishReviewStarted(run.id);
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found one high-risk issue in the webhook path.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'high',
            title: 'Signature validation can be bypassed',
            body: 'The raw body must be part of the signature verification input.',
          },
        ],
      },
    });

    const publication = await publisher.publishReviewRun(run.id);

    expect(client.createCheckRun).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        headSha: 'abc123def456',
        status: 'in_progress',
      }),
    );
    expect(client.updateCheckRun).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        checkRunId: 'check_1',
        status: 'completed',
        conclusion: 'success',
      }),
    );
    expect(client.createIssueComment).toHaveBeenCalledTimes(1);
    expect(publication).toEqual(
      expect.objectContaining({
        reviewRunId: 'run_opened_001',
        checkRunId: 'check_1',
        summaryCommentId: 'comment_1',
      }),
    );
    expect(store.listReviewPublications()).toEqual([
      expect.objectContaining({
        reviewRunId: 'run_opened_001',
        checkRunId: 'check_1',
        summaryCommentId: 'comment_1',
      }),
    ]);
  });

  it('reuses the prior check run on reruns and only creates a sticky comment when findings need one', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const firstRun = seedRun(store, {
      deliveryId: 'delivery-opened-001',
      headSha: 'abc123def456',
      runId: 'run_opened_001',
    });
    await publisher.publishReviewStarted(firstRun.id);
    store.updateReviewRunResult(firstRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'neutral',
        summary: 'No actionable issues found.',
        findings: [],
      },
    });
    await publisher.publishReviewRun(firstRun.id);

    const secondRun = seedRun(store, {
      deliveryId: 'delivery-opened-002',
      headSha: 'def789ghi000',
      runId: 'run_opened_002',
    });
    await publisher.publishReviewStarted(secondRun.id);
    store.updateReviewRunResult(secondRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found one medium issue.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 15,
            severity: 'medium',
            title: 'Delivery replay can bypass dedupe if the store is reset',
            body: 'Persist the delivery reservation before scheduling a new run.',
          },
        ],
      },
    });
    const secondPublication = await publisher.publishReviewRun(secondRun.id);

    expect(client.createCheckRun).toHaveBeenCalledTimes(1);
    expect(client.createIssueComment).toHaveBeenCalledTimes(1);
    expect(client.updateCheckRun).toHaveBeenCalledTimes(3);
    expect(client.updateIssueComment).not.toHaveBeenCalled();
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('run_opened_002');
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('def789ghi000');
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('Found one medium issue.');
    expect(client.createIssueComment.mock.calls[0]?.[0].body).not.toContain('No actionable issues found.');
    expect(secondPublication).toEqual(
      expect.objectContaining({
        reviewRunId: 'run_opened_002',
        checkRunId: 'check_1',
        summaryCommentId: 'comment_1',
      }),
    );
  });

  it('updates an existing sticky summary marker comment when no publication record exists yet', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = {
      ...createPublisherClient(),
      listIssueComments: vi.fn().mockResolvedValue([
        {
          id: 'comment_existing',
          body: '<!-- openreview:summary -->\n## OpenReview — success\n\nOld summary',
        },
      ]),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_existing' }),
    };
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-opened-004',
      headSha: 'abc123def456',
      runId: 'run_opened_004',
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found one high-risk issue in the webhook path.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'high',
            title: 'Signature validation can be bypassed',
            body: 'The raw body must be part of the signature verification input.',
          },
        ],
      },
    });

    const publication = await publisher.publishReviewRun(run.id);

    expect(client.createIssueComment).not.toHaveBeenCalled();
    expect(client.updateIssueComment).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        commentId: 'comment_existing',
        body: expect.stringContaining('run_opened_004'),
      }),
    );
    expect(publication.summaryCommentId).toBe('comment_existing');
  });

  it('hides a prior sticky summary comment on a clean rerun with no findings', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const firstRun = seedRun(store, {
      deliveryId: 'delivery-opened-006',
      headSha: 'abc123def456',
      runId: 'run_opened_006',
    });
    await publisher.publishReviewStarted(firstRun.id);
    store.updateReviewRunResult(firstRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found one medium issue.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 15,
            severity: 'medium',
            title: 'Delivery replay can bypass dedupe if the store is reset',
            body: 'Persist the delivery reservation before scheduling a new run.',
          },
        ],
      },
    });
    await publisher.publishReviewRun(firstRun.id);

    const secondRun = seedRun(store, {
      deliveryId: 'delivery-opened-007',
      headSha: 'def789ghi000',
      runId: 'run_opened_007',
    });
    await publisher.publishReviewStarted(secondRun.id);
    store.updateReviewRunResult(secondRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'neutral',
        summary: 'No actionable issues found.',
        findings: [],
      },
    });

    const publication = await publisher.publishReviewRun(secondRun.id);

    expect(client.updateIssueComment).toHaveBeenCalledTimes(1);
    expect(client.updateIssueComment).toHaveBeenCalledWith({
      repository: 'octo-org/openreview-fixtures',
      commentId: 'comment_1',
      body: '<!-- openreview:summary -->',
    });
    expect(client.createIssueComment).toHaveBeenCalledTimes(1);
    expect(publication.summaryCommentId).toBe('comment_1');
  });

  it('publishes degraded output as partial/neutral with redacted diagnostics', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-opened-003',
      headSha: 'abc123def456',
      runId: 'run_opened_003',
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'neutral',
        summary: 'OpenReview completed with degraded provider output.',
        findings: [],
        diagnostics: {
          provider: 'openrouter',
          model: 'openrouter/test-model',
          errorCode: 'PROVIDER_RESPONSE_INVALID',
          message: 'Provider returned malformed review output',
          warnings: ['OpenRouter response was not valid ReviewResult JSON'],
        },
      },
    });

    await publisher.publishReviewRun(run.id);

    expect(client.createCheckRun).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        headSha: 'abc123def456',
        status: 'completed',
        conclusion: 'neutral',
      }),
    );
    expect(client.createIssueComment).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: 'octo-org/openreview-fixtures',
        issueNumber: 42,
        body: expect.stringContaining('## Summary by OpenReview'),
      }),
    );
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('PROVIDER_RESPONSE_INVALID');
    expect(client.createIssueComment.mock.calls[0]?.[0].body).not.toContain('or-test-secret');
  });

  it('renders optional walkthrough and risk summaries in the sticky PR summary comment', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-opened-005',
      headSha: 'abc123def456',
      runId: 'run_opened_005',
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found one high-risk issue in the webhook path.',
        walkthroughSummary: 'The handler trusts the signature before confirming the raw payload match.',
        riskSummary: 'An attacker can replay or tamper with webhook input if the raw payload is not bound.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'high',
            title: 'Signature validation can be bypassed',
            body: 'The raw body must be part of the signature verification input.',
          },
        ],
      } as any,
    });

    await publisher.publishReviewRun(run.id);

    expect(client.createIssueComment).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('### Walkthrough'),
      }),
    );
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain(
      '### Risk Assessment',
    );
  });

  it('keeps a compact list of all findings in the check run summary when long bodies force comment truncation', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-opened-008',
      headSha: 'abc123def456',
      runId: 'run_opened_008',
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'OpenReview found multiple high-signal issues.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'high',
            title: 'First critical finding',
            body: 'A'.repeat(40_000),
          },
          {
            path: 'src/http/shutdown.ts',
            line: 37,
            severity: 'medium',
            title: 'Second important finding',
            body: 'B'.repeat(40_000),
          },
        ],
      },
    });

    await publisher.publishReviewRun(run.id);

    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('Review output was truncated');
    expect(client.createCheckRun).toHaveBeenCalledWith(
      expect.objectContaining({
        output: expect.objectContaining({
          summary: expect.stringContaining('First critical finding'),
        }),
      }),
    );
    expect(client.createCheckRun).toHaveBeenCalledWith(
      expect.objectContaining({
        output: expect.objectContaining({
          summary: expect.stringContaining('Second important finding'),
        }),
      }),
    );
  });

  it('caps the check run summary when the finding list itself is too large', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-opened-009',
      headSha: 'abc123def456',
      runId: 'run_opened_009',
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'OpenReview found a large number of issues.',
        findings: Array.from({ length: 250 }, (_, index) => ({
          path: `src/file-${index}.ts`,
          line: index + 1,
          severity: index % 2 === 0 ? 'medium' : 'low',
          title: `Finding ${index} ${'X'.repeat(60)}`,
          body: 'Concise body',
        })),
      },
    });

    await publisher.publishReviewRun(run.id);

    const completedCheckRunCall = client.createCheckRun.mock.calls[0]?.[0];
    expect(completedCheckRunCall.output.summary.length).toBeLessThanOrEqual(10_000);
    expect(completedCheckRunCall.output.summary).toContain('omitted from the summary');
  });
});
