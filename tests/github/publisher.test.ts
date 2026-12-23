import { createHash } from 'node:crypto';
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

const AUTH_DIFF = [
  'diff --git a/src/auth.ts b/src/auth.ts',
  '--- a/src/auth.ts',
  '+++ b/src/auth.ts',
  '@@ -9,0 +10,2 @@',
  '+if (!auth) {',
  '+  throw new Error("unauthorized");',
].join('\n');

function seedTrackedObservation(
  store: ReviewStateStore,
  input: {
    repository?: string;
    runId: string;
    identityComposite: string;
    fingerprint: string;
  },
) {
  const repoId = input.repository ?? 'octo-org/openreview-fixtures';
  const trackedFinding = store.insertTrackedFinding({
    repoId,
    identityComposite: input.identityComposite,
    firstSeenRunId: input.runId,
    lastSeenRunId: input.runId,
  });

  store.insertObservation({
    trackedFindingId: trackedFinding.id,
    runId: input.runId,
    fingerprint: input.fingerprint,
    identityJson: JSON.stringify({ composite: input.identityComposite }),
    outcome: 'published',
  });

  return trackedFinding;
}

function createLegacyFindingFingerprint(input: {
  path: string;
  severity: string;
  title: string;
}): string {
  return createHash('sha256')
    .update(
      [
        input.path.toLowerCase(),
        input.severity,
        input.title.toLowerCase().replace(/\s+/g, ' ').trim(),
      ].join('::'),
    )
    .digest('hex')
    .slice(0, 16);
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
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('**Findings:** 1 high');
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('🔴 High priority');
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
    expect(client.createIssueComment.mock.calls[0]?.[0].body).not.toContain(
      'No actionable issues found.',
    );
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
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain(
      'PROVIDER_RESPONSE_INVALID',
    );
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
        walkthroughSummary:
          'The handler trusts the signature before confirming the raw payload match.',
        riskSummary:
          'An attacker can replay or tamper with webhook input if the raw payload is not bound.',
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
    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain('### Risk Assessment');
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

    expect(client.createIssueComment.mock.calls[0]?.[0].body).toContain(
      'Review output was truncated',
    );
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

// ---------------------------------------------------------------------------
// Task 8: Exemplar persistence from publication outcomes
// ---------------------------------------------------------------------------

describe('exemplar persistence from publication', () => {
  let store: ReturnType<typeof createReviewStateStore>;

  afterEach(() => {
    store.close();
  });

  it('creates exemplar rows for each published finding', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-exemplar-001',
      headSha: 'sha-exemplar-001',
      runId: 'run_exemplar_001',
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found two issues.',
        findings: [
          {
            path: 'src/auth.ts',
            line: 10,
            severity: 'high',
            title: 'Missing auth check',
            body: 'The endpoint lacks authentication verification.',
          },
          {
            path: 'src/db.ts',
            line: 42,
            severity: 'medium',
            title: 'SQL injection risk',
            body: 'User input is concatenated into query.',
          },
        ],
      },
    });

    await publisher.publishReviewRun(run.id);

    const exemplars = store.getExemplarsByRepo('octo-org/openreview-fixtures');
    expect(exemplars).toHaveLength(2);
    expect(exemplars.every((e) => e.outcome === 'published')).toBe(true);
    expect(exemplars.every((e) => e.reviewRunId === 'run_exemplar_001')).toBe(true);
    expect(exemplars.some((e) => e.path === 'src/auth.ts')).toBe(true);
    expect(exemplars.some((e) => e.path === 'src/db.ts')).toBe(true);
    expect(exemplars.every((e) => e.findingFingerprint)).toBe(true);
  });

  it('exemplar upsert is idempotent by fingerprint + run_id', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = createPublisherClient();
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-exemplar-idem-001',
      headSha: 'sha-exemplar-idem-001',
      runId: 'run_exemplar_idem_001',
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'One finding.',
        findings: [
          {
            path: 'src/auth.ts',
            line: 10,
            severity: 'high',
            title: 'Missing auth check',
            body: 'The endpoint lacks authentication verification.',
          },
        ],
      },
    });

    // Publish twice — should not duplicate exemplars
    await publisher.publishReviewRun(run.id);
    await publisher.publishReviewRun(run.id);

    const exemplars = store.getExemplarsByRepo('octo-org/openreview-fixtures');
    expect(exemplars).toHaveLength(1);
  });

  it('superseded publications do not erase previous exemplar history', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const deleteComment = vi.fn().mockResolvedValue(undefined);
    const client = {
      ...createPublisherClient(),
      deleteReviewComment: deleteComment,
      createReviewComment: vi.fn().mockResolvedValue({ id: 'inline_1' }),
    };
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    // First run with findings
    const run1 = seedRun(store, {
      deliveryId: 'delivery-exemplar-sup-001',
      headSha: 'sha-sup-001',
      runId: 'run_exemplar_sup_001',
    });
    store.updateReviewRunResult(run1.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'First review.',
        findings: [
          {
            path: 'src/auth.ts',
            line: 10,
            severity: 'high',
            title: 'Missing auth check',
            body: 'Auth check missing.',
          },
        ],
      },
    });
    // Add a review request so inline publisher can work
    store.updateReviewRunContext(run1.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: 'sha-sup-001',
        title: 'Test PR',
        body: '',
        diff: '',
      },
    });
    await publisher.publishReviewRun(run1.id);

    // Second run supersedes first
    const run2 = seedRun(store, {
      deliveryId: 'delivery-exemplar-sup-002',
      headSha: 'sha-sup-002',
      runId: 'run_exemplar_sup_002',
    });
    store.updateReviewRunResult(run2.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Second review.',
        findings: [
          {
            path: 'src/db.ts',
            line: 5,
            severity: 'medium',
            title: 'SQL injection',
            body: 'Unsafe query.',
          },
        ],
      },
    });
    await publisher.publishReviewRun(run2.id);

    // Both runs should have exemplars preserved
    const exemplars = store.getExemplarsByRepo('octo-org/openreview-fixtures');
    expect(exemplars).toHaveLength(2);
    expect(exemplars.some((e) => e.reviewRunId === 'run_exemplar_sup_001')).toBe(true);
    expect(exemplars.some((e) => e.reviewRunId === 'run_exemplar_sup_002')).toBe(true);
  });

  it('updateExemplarOutcome updates outcome from feedback', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    // Create an exemplar from publication
    store.upsertExemplar({
      repoId: 'octo-org/my-repo',
      findingFingerprint: 'fp-feedback-001',
      reviewRunId: 'run_001',
      outcome: 'published',
      severity: 'high',
      title: 'Auth check missing',
      path: 'src/auth.ts',
      line: 10,
    });

    // Simulate maintainer feedback — mark as helpful
    const updated = store.updateExemplarOutcome({
      repoId: 'octo-org/my-repo',
      findingFingerprint: 'fp-feedback-001',
      outcome: 'helpful',
      feedbackActor: 'maintainer@example.com',
    });

    expect(updated).not.toBeNull();
    expect(updated!.outcome).toBe('helpful');
    expect(updated!.feedbackActor).toBe('maintainer@example.com');
    expect(updated!.updatedAt).toBeTruthy();
  });

  it('updateExemplarOutcome marks as false_positive from negative feedback', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    store.upsertExemplar({
      repoId: 'octo-org/my-repo',
      findingFingerprint: 'fp-feedback-002',
      reviewRunId: 'run_002',
      outcome: 'published',
      severity: 'medium',
      title: 'Unused variable',
      path: 'src/utils.ts',
      line: 5,
    });

    const updated = store.updateExemplarOutcome({
      repoId: 'octo-org/my-repo',
      findingFingerprint: 'fp-feedback-002',
      outcome: 'false_positive',
      feedbackActor: 'dev@example.com',
    });

    expect(updated).not.toBeNull();
    expect(updated!.outcome).toBe('false_positive');
  });

  it('updateExemplarOutcome returns null when no matching exemplar exists', () => {
    store = createReviewStateStore({ databasePath: ':memory:' });

    const result = store.updateExemplarOutcome({
      repoId: 'octo-org/my-repo',
      findingFingerprint: 'nonexistent-fp',
      outcome: 'helpful',
    });

    expect(result).toBeNull();
  });
});

describe('publication projection persistence', () => {
  let store: ReturnType<typeof createReviewStateStore>;

  afterEach(() => {
    store.close();
  });

  it('creates projection rows for published inline findings linked by tracked observations', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = {
      ...createPublisherClient(),
      createReviewComment: vi.fn().mockResolvedValue({ id: 'inline_1' }),
    };
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const run = seedRun(store, {
      deliveryId: 'delivery-projection-001',
      headSha: 'sha-projection-001',
      runId: 'run_projection_001',
    });
    store.updateReviewRunContext(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: run.headSha,
        title: 'Projection PR',
        body: '',
        diff: AUTH_DIFF,
      },
    });
    const fingerprint = createLegacyFindingFingerprint({
      path: 'src/auth.ts',
      severity: 'high',
      title: 'Missing auth check',
    });
    const trackedFinding = seedTrackedObservation(store, {
      runId: run.id,
      identityComposite: 'rule:auth|path:src/auth.ts|snippet:missing-auth',
      fingerprint,
    });
    store.updateReviewRunResult(run.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found one issue.',
        findings: [
          {
            path: 'src/auth.ts',
            line: 10,
            severity: 'high',
            title: 'Missing auth check',
            body: 'Requests reach the endpoint before authentication runs.',
          },
        ],
      },
    });

    await publisher.publishReviewRun(run.id);

    const projections = store.getProjectionsByRun(run.id);
    expect(projections).toEqual([
      expect.objectContaining({
        trackedFindingId: trackedFinding.id,
        reviewRunId: run.id,
        commentId: 'inline_1',
        commentType: 'inline',
        status: 'active',
      }),
    ]);
    expect(projections[0]?.projectionKey).toContain(fingerprint);
  });

  it('supersedes an active projection and creates a replacement on rerun for the same tracked finding', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const client = {
      ...createPublisherClient(),
      createReviewComment: vi
        .fn()
        .mockResolvedValueOnce({ id: 'inline_1' })
        .mockResolvedValueOnce({ id: 'inline_2' }),
      deleteReviewComment: vi.fn().mockResolvedValue(undefined),
    };
    const publisher = createGitHubPublisher({
      store,
      clientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(client),
      },
    });

    const firstRun = seedRun(store, {
      deliveryId: 'delivery-projection-002',
      headSha: 'sha-projection-002',
      runId: 'run_projection_002',
    });
    store.updateReviewRunContext(firstRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: firstRun.headSha,
        title: 'Projection PR',
        body: '',
        diff: AUTH_DIFF,
      },
    });
    const fingerprint = createLegacyFindingFingerprint({
      path: 'src/auth.ts',
      severity: 'high',
      title: 'Missing auth check',
    });
    const trackedFinding = seedTrackedObservation(store, {
      runId: firstRun.id,
      identityComposite: 'rule:auth|path:src/auth.ts|snippet:missing-auth',
      fingerprint,
    });
    store.updateReviewRunResult(firstRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found one issue.',
        findings: [
          {
            path: 'src/auth.ts',
            line: 10,
            severity: 'high',
            title: 'Missing auth check',
            body: 'Requests reach the endpoint before authentication runs.',
          },
        ],
      },
    });
    await publisher.publishReviewRun(firstRun.id);

    const secondRun = seedRun(store, {
      deliveryId: 'delivery-projection-003',
      headSha: 'sha-projection-003',
      runId: 'run_projection_003',
    });
    store.updateReviewRunContext(secondRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewRequest: {
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
        headSha: secondRun.headSha,
        title: 'Projection PR rerun',
        body: '',
        diff: AUTH_DIFF,
      },
    });
    store.insertObservation({
      trackedFindingId: trackedFinding.id,
      runId: secondRun.id,
      fingerprint,
      identityJson: JSON.stringify({
        composite: 'rule:auth|path:src/auth.ts|snippet:missing-auth',
      }),
      outcome: 'published',
    });
    store.updateTrackedFinding(trackedFinding.id, { lastSeenRunId: secondRun.id });
    store.updateReviewRunResult(secondRun.id, {
      phase: 'reviewed',
      status: 'completed',
      reviewResult: {
        outcome: 'success',
        summary: 'Found the same issue again.',
        findings: [
          {
            path: 'src/auth.ts',
            line: 10,
            severity: 'high',
            title: 'Missing auth check',
            body: 'Authentication still happens after the endpoint starts work.',
          },
        ],
      },
    });

    await publisher.publishReviewRun(secondRun.id);

    const firstRunProjections = store.getProjectionsByRun(firstRun.id);
    const secondRunProjections = store.getProjectionsByRun(secondRun.id);
    expect(firstRunProjections).toHaveLength(1);
    expect(firstRunProjections[0]?.status).toBe('superseded');
    expect(secondRunProjections).toEqual([
      expect.objectContaining({
        trackedFindingId: trackedFinding.id,
        reviewRunId: secondRun.id,
        commentId: 'inline_2',
        commentType: 'inline',
        status: 'active',
      }),
    ]);
    expect(store.getActiveProjection(trackedFinding.id)).toEqual(
      expect.objectContaining({
        reviewRunId: secondRun.id,
        commentId: 'inline_2',
      }),
    );
  });
});
