import { describe, expect, it } from 'vitest';

import { buildLocalReviewRequest } from '../../src/cli/local-review-request.js';

describe('local review request contracts', () => {
  it('builds a canonical ReviewRequest for staged changes with repo policy attached', async () => {
    await expect(
      buildLocalReviewRequest({
        target: { mode: 'staged' },
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        reviewPolicy: expect.objectContaining({
          instructions: expect.any(String),
        }),
        diff: expect.any(String),
        files: expect.any(Array),
      }),
    );
  });

  it('supports worktree and branch diff modes through the same request shape', async () => {
    await expect(
      buildLocalReviewRequest({
        target: { mode: 'branch', baseRef: 'main' },
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.any(String),
      }),
    );
  });
});
