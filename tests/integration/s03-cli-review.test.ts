import { describe, expect, it } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';

describe('S03 CLI review parity contracts', () => {
  it('runs the shared review engine locally for staged changes and returns structured terminal output', async () => {
    await expect(runOpenReviewCli(['--staged'])).resolves.toEqual(
      expect.objectContaining({
        exitCode: 0,
        stdout: expect.stringContaining('OpenReview'),
      }),
    );
  });
});
