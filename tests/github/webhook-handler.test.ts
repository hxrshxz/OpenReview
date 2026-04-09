import crypto from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitHubWebhookHandler } from '../../src/github/webhook-handler.js';
import { createReviewStateStore, type ReviewStateStore } from '../../src/storage/sqlite.js';

const secret = 'webhook-secret';
const payload = JSON.stringify({
  action: 'opened',
  installation: { id: 7 },
  number: 42,
  pull_request: {
    number: 42,
    head: { sha: 'abc123def456' },
    base: { repo: { full_name: 'octo-org/openreview-fixtures' } },
  },
  repository: { full_name: 'octo-org/openreview-fixtures' },
});

function sign(body: string): string {
  const digest = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return `sha256=${digest}`;
}

describe('github webhook handler slice contract', () => {
  let store: ReviewStateStore;

  afterEach(() => {
    store.close();
  });

  it('accepts supported signed pull_request deliveries and schedules one review run per delivery id', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn().mockResolvedValue({
        status: 'queued',
        reviewRunId: 'run_opened_001',
      }),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-opened-001',
        eventName: 'pull_request',
        signature: sign(payload),
        body: payload,
      }),
    ).resolves.toEqual({
      status: 'accepted',
      deliveryId: 'delivery-opened-001',
      reviewRunId: 'run_opened_001',
    });

    expect(reviewRunner.schedulePullRequestReview).toHaveBeenCalledWith({
      deliveryId: 'delivery-opened-001',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'abc123def456',
      triggerSource: 'automatic',
    });
    expect(store.listWebhookDeliveries()).toEqual([
      expect.objectContaining({
        deliveryId: 'delivery-opened-001',
        status: 'accepted',
        reviewRunId: 'run_opened_001',
      }),
    ]);
  });

  it('dedupes duplicate delivery ids and does not schedule a second review run', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn().mockResolvedValue({
        status: 'queued',
        reviewRunId: 'run_opened_001',
      }),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const first = await handler.handleDelivery({
      deliveryId: 'delivery-opened-001',
      eventName: 'pull_request',
      signature: sign(payload),
      body: payload,
    });
    const second = await handler.handleDelivery({
      deliveryId: 'delivery-opened-001',
      eventName: 'pull_request',
      signature: sign(payload),
      body: payload,
    });

    expect(first).toEqual({
      status: 'accepted',
      deliveryId: 'delivery-opened-001',
      reviewRunId: 'run_opened_001',
    });
    expect(second).toEqual(first);
    expect(reviewRunner.schedulePullRequestReview).toHaveBeenCalledTimes(1);
  });

  it('ignores synchronize deliveries for pull requests that are still draft', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const draftSynchronizePayload = JSON.stringify({
      action: 'synchronize',
      installation: { id: 7 },
      number: 42,
      pull_request: {
        number: 42,
        head: { sha: 'abc123def456' },
        draft: true,
      },
      repository: { full_name: 'octo-org/openreview-fixtures' },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-draft-sync-001',
        eventName: 'pull_request',
        signature: sign(draftSynchronizePayload),
        body: draftSynchronizePayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-draft-sync-001',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
    expect(store.listWebhookDeliveries()).toEqual([]);
  });

  it('ignores reopened deliveries for pull requests that are still draft', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const draftReopenedPayload = JSON.stringify({
      action: 'reopened',
      installation: { id: 7 },
      number: 42,
      pull_request: {
        number: 42,
        head: { sha: 'abc123def456' },
        draft: true,
      },
      repository: { full_name: 'octo-org/openreview-fixtures' },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-draft-reopened-001',
        eventName: 'pull_request',
        signature: sign(draftReopenedPayload),
        body: draftReopenedPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-draft-reopened-001',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
    expect(store.listWebhookDeliveries()).toEqual([]);
  });

  it('rejects invalid signatures with a stable error code instead of silently accepting work', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner: {
        schedulePullRequestReview: vi.fn(),
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-invalid-002',
        eventName: 'pull_request',
        signature: 'sha256=not-a-real-signature',
        body: payload,
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_WEBHOOK_SIGNATURE',
    });

    expect(store.listWebhookDeliveries()).toEqual([]);
  });

  it('ignores unsupported pull request comments without scheduling a review run', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'looks good to me',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-001',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-001',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
    expect(store.listWebhookDeliveries()).toEqual([]);
  });

  it('records feedback-only comments without requiring head SHA resolution', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '/openreview feedback helpful reason the walkthrough made the regression easy to verify',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-feedback-no-head-001',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'recorded',
      deliveryId: 'delivery-feedback-no-head-001',
    });

    expect(installationClientFactory.createInstallationClient).not.toHaveBeenCalled();
    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
    expect(store.findWebhookDelivery('delivery-feedback-no-head-001')).toEqual(
      expect.objectContaining({
        deliveryId: 'delivery-feedback-no-head-001',
        status: 'recorded',
      }),
    );
    expect(store.findWebhookDelivery('delivery-feedback-no-head-001')?.headSha).toBeUndefined();
  });

  it('dedupes redelivered feedback comments by delivery id instead of recording duplicate feedback rows', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn(),
    };
    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
    });
    const feedbackStore = store as ReviewStateStore & {
      listReviewFeedback: (input: {
        repository: string;
        pullRequestNumber: number;
      }) => Array<{ category: string }>;
    };

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '/openreview feedback helpful reason the walkthrough made the regression easy to verify',
      },
    });

    const first = await handler.handleDelivery({
      deliveryId: 'delivery-feedback-dedupe-002',
      eventName: 'issue_comment',
      signature: sign(commentPayload),
      body: commentPayload,
    });
    const second = await handler.handleDelivery({
      deliveryId: 'delivery-feedback-dedupe-002',
      eventName: 'issue_comment',
      signature: sign(commentPayload),
      body: commentPayload,
    });

    expect(first).toEqual({
      status: 'recorded',
      deliveryId: 'delivery-feedback-dedupe-002',
    });
    expect(second).toEqual(first);
    expect(
      feedbackStore.listReviewFeedback({
        repository: 'octo-org/openreview-fixtures',
        pullRequestNumber: 42,
      }),
    ).toHaveLength(1);
  });

  it('does not persist a feedback-only delivery as recorded until the feedback write succeeds, allowing redelivery retry after failure', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn(),
    };
    const recordFeedbackDelivery = vi
      .spyOn(store, 'recordFeedbackDelivery')
      .mockImplementationOnce(() => {
        throw new Error('sqlite feedback insert failed');
      });
    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
    });
    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '/openreview feedback helpful reason retry should still work after a write failure',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-feedback-retry-003',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).rejects.toThrow('sqlite feedback insert failed');

    expect(store.findWebhookDelivery('delivery-feedback-retry-003')).toBeNull();

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-feedback-retry-003',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'recorded',
      deliveryId: 'delivery-feedback-retry-003',
    });

    expect(recordFeedbackDelivery).toHaveBeenCalledTimes(2);
    expect(store.findWebhookDelivery('delivery-feedback-retry-003')).toEqual(
      expect.objectContaining({
        deliveryId: 'delivery-feedback-retry-003',
        status: 'recorded',
      }),
    );
  });

  it('ignores /openreview index when index builders are not configured', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn(),
    };
    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
    });
    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '/openreview index',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-index-ignore-001',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-index-ignore-001',
    });

    expect(installationClientFactory.createInstallationClient).not.toHaveBeenCalled();
    expect(store.findRepoIndex('octo-org/openreview-fixtures')).toBeNull();
  });

  it('stores the resolved pull request head SHA when /openreview index is configured', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          headSha: 'resolved-index-sha-123',
        }),
      }),
    };
    const treeClient = {
      getTree: vi.fn().mockResolvedValue([{ path: 'src/index.ts', type: 'blob', size: 12 }]),
      getFileContent: vi.fn().mockResolvedValue('export const value = 1;'),
    };
    const treeSummarizer = {
      summarizeFile: vi.fn().mockResolvedValue('Entry point'),
      summarizeDirectory: vi.fn().mockResolvedValue('Source directory'),
    };
    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
      treeClient,
      treeSummarizer,
    });
    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '/openreview index',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-index-ready-002',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'recorded',
      deliveryId: 'delivery-index-ready-002',
    });

    await vi.waitFor(() => {
      expect(store.findRepoIndex('octo-org/openreview-fixtures')).toEqual(
        expect.objectContaining({
          repository: 'octo-org/openreview-fixtures',
          headSha: 'resolved-index-sha-123',
          status: 'ready',
        }),
      );
    });

    expect(treeClient.getTree).toHaveBeenCalledWith(
      'octo-org',
      'openreview-fixtures',
      'resolved-index-sha-123',
    );
    expect(treeClient.getFileContent).toHaveBeenCalledWith(
      'octo-org',
      'openreview-fixtures',
      'src/index.ts',
      'resolved-index-sha-123',
    );
  });

  it('ignores ordinary discussion comments that mention review keywords without clearly directing the bot', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'I can explain the latest findings in standup',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-ordinary-002',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-ordinary-002',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores generic polite requests that are not explicitly directed at OpenReview', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'Could you summarize this for the team?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-polite-007',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-polite-007',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores ordinary mentions of OpenReview that are not direct bot addresses', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'I think OpenReview should summarize this later',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-mention-010',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-mention-010',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores past-tense OpenReview mentions instead of treating them as a new security request', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview already did a security pass, please ignore',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-mention-011',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-mention-011',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores directly addressed status discussion that mentions security without requesting action', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, security already passed',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-addressed-012',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-addressed-012',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores directly addressed explain-why questions about prior security status', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, can you explain why the security review already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-addressed-why-013',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-addressed-why-013',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores directly addressed review-how questions about prior security outcome', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, would you review how security passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-addressed-how-014',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-addressed-how-014',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores directly addressed summary discussion without a request verb', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, the summary above looks right',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-addressed-013',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-addressed-013',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores directly addressed rerun discussion without asking for a rerun', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview rerun behavior seems flaky',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-addressed-014',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-addressed-014',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores directly addressed suppression discussion without asking for suppression', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, suppression is too aggressive',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-addressed-015',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-addressed-015',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed meta-questions about whether security already passed', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, can you tell me whether the security review already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-016',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-016',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed meta-questions about whether the summary looks right', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, can you tell me if the summary above looks right?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-017',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-017',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed can-you-explain meta-questions about prior security results', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, can you explain whether the security review already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-019',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-019',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed filler-word explain meta-questions about prior security results', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, can you explain to me whether the security review already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-025',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-025',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed review-whether-security meta-questions', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '@openreview, can you review whether security already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-021',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-021',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed would-you-review-if-security meta-questions', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, would you review if security already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-022',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-022',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed security-review status questions', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, security review already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-023',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-023',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores addressed can-you-do-security-review meta-questions', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, can you do a security review whether this already passed?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-meta-024',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-meta-024',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('accepts @openreview punctuation forms for bounded requests', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn().mockResolvedValue({
        status: 'queued',
        reviewRunId: 'run_comment_020',
      }),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          headSha: 'resolvedsha123',
        }),
      }),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '@openreview, please rerun the review',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-intent-020',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'accepted',
      deliveryId: 'delivery-comment-intent-020',
      reviewRunId: 'run_comment_020',
    });

    expect(reviewRunner.schedulePullRequestReview).toHaveBeenCalledWith({
      deliveryId: 'delivery-comment-intent-020',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'resolvedsha123',
      triggerSource: 'command',
      interactionIntent: 'rerun',
      commandId: 'delivery-comment-intent-020',
    });
  });

  it('routes direct imperative explain requests through the shared command trigger', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn().mockResolvedValue({
        status: 'queued',
        reviewRunId: 'run_comment_018',
      }),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          headSha: 'resolvedsha123',
        }),
      }),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview explain the latest findings',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-intent-018',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'accepted',
      deliveryId: 'delivery-comment-intent-018',
      reviewRunId: 'run_comment_018',
    });

    expect(reviewRunner.schedulePullRequestReview).toHaveBeenCalledWith({
      deliveryId: 'delivery-comment-intent-018',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'resolvedsha123',
      triggerSource: 'command',
      interactionIntent: 'explain',
      commandId: 'delivery-comment-intent-018',
    });
  });

  it("ignores negated freeform phrasing like don't rerun", async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: "don't rerun this yet",
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-negated-003',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-negated-003',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores can you not rerun phrasing', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'can you not rerun this yet?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-negated-008',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-negated-008',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores could you not summarize phrasing', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'could you not summarize this?',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-negated-009',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-negated-009',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores negated security review phrasing', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'do not review this for security yet',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-negated-security-004',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-negated-security-004',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores non-openreview slash commands instead of treating them as unsupported openreview commands', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '/retest',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-slash-005',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-slash-005',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('ignores other bot slash commands like /copilot review', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn(),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: '/copilot review',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-ignore-slash-006',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'ignored',
      deliveryId: 'delivery-comment-ignore-slash-006',
    });

    expect(reviewRunner.schedulePullRequestReview).not.toHaveBeenCalled();
  });

  it('routes freeform issue comments through the shared command trigger with their parsed interaction intent', async () => {
    store = createReviewStateStore({ databasePath: ':memory:' });
    const reviewRunner = {
      schedulePullRequestReview: vi.fn().mockResolvedValue({
        status: 'queued',
        reviewRunId: 'run_comment_002',
      }),
    };
    const installationClientFactory = {
      createInstallationClient: vi.fn().mockReturnValue({
        getPullRequest: vi.fn().mockResolvedValue({
          headSha: 'resolvedsha123',
        }),
      }),
    };

    const handler = createGitHubWebhookHandler({
      webhookSecret: secret,
      store,
      reviewRunner,
      installationClientFactory,
    });

    const commentPayload = JSON.stringify({
      action: 'created',
      installation: { id: 7 },
      repository: { full_name: 'octo-org/openreview-fixtures' },
      issue: {
        number: 42,
        pull_request: {
          url: 'https://api.github.test/repos/octo-org/openreview-fixtures/pulls/42',
        },
      },
      comment: {
        body: 'OpenReview, please explain the latest findings',
      },
    });

    await expect(
      handler.handleDelivery({
        deliveryId: 'delivery-comment-intent-002',
        eventName: 'issue_comment',
        signature: sign(commentPayload),
        body: commentPayload,
      }),
    ).resolves.toEqual({
      status: 'accepted',
      deliveryId: 'delivery-comment-intent-002',
      reviewRunId: 'run_comment_002',
    });

    expect(reviewRunner.schedulePullRequestReview).toHaveBeenCalledWith({
      deliveryId: 'delivery-comment-intent-002',
      installationId: 7,
      repository: 'octo-org/openreview-fixtures',
      pullRequestNumber: 42,
      headSha: 'resolvedsha123',
      triggerSource: 'command',
      interactionIntent: 'explain',
      commandId: 'delivery-comment-intent-002',
    });
  });
});
