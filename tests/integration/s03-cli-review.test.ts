import { afterEach, describe, expect, it } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';
import type { ReviewEngine, ReviewResult } from '../../src/review/review-engine.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';

describe('S03 CLI review parity contracts', () => {
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('runs the shared review engine locally for staged changes and returns structured terminal output', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);
    const reviewEngine: ReviewEngine = {
      async review(): Promise<ReviewResult> {
        return {
          outcome: 'success',
          summary: 'Found one high-risk issue in the webhook path.',
          findings: [
            {
              path: 'src/github/webhook-handler.ts',
              line: 2,
              severity: 'high',
              title: 'Signature validation can be bypassed',
              body: 'The raw body must be part of the signature verification input.',
            },
          ],
        };
      },
    };

    await expect(runOpenReviewCli(['--staged', '--cwd', repo.cwd], { reviewEngine })).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
      }),
    );
  });
});
