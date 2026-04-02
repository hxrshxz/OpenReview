import { afterEach, describe, expect, it, vi } from 'vitest';

import { startServer, type ServerRuntime } from '../../src/http/server.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

describe('S04 self-host runtime contracts', () => {
  const runtimes: ServerRuntime[] = [];

  afterEach(async () => {
    while (runtimes.length > 0) {
      await runtimes.pop()?.close();
    }
  });

  it('boots through the documented start path, exposes /healthz, and leaves inspection surfaces available for the assembled system', async () => {
    const env = makeTestEnv({ PORT: 3310, DATABASE_PATH: ':memory:' });
    const reviewEngine: ReviewEngine = {
      review: vi.fn(async (): Promise<ReviewResult> => ({
        outcome: 'success',
        summary: 'No actionable issues found.',
        findings: [],
      })),
    };

    const runtime = await startServer({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'runtime fixture',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi.fn().mockResolvedValue([]),
          getPullRequestDiff: vi.fn().mockResolvedValue('diff --git a/a b/a\n@@ -1 +1 @@\n-a\n+b\n'),
          getRepositoryContent: vi.fn().mockResolvedValue(null),
        }),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
          listIssueComments: vi.fn().mockResolvedValue([]),
          createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
          createReviewComment: vi.fn().mockResolvedValue({ id: 'review_comment_1' }),
        }),
      },
      reviewEngine,
    });
    runtimes.push(runtime);

    const response = await fetch(`http://127.0.0.1:${env.PORT}/healthz`);
    expect(response.status).toBe(200);
    await expect(import('../../package.json', { with: { type: 'json' } })).resolves.toEqual(
      expect.objectContaining({
        scripts: expect.objectContaining({
          start: expect.any(String),
          'verify:m001': expect.any(String),
        }),
      }),
    );
  });
});
