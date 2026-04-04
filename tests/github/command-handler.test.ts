import { describe, expect, it } from 'vitest';

import { PullRequestCommandError, parsePullRequestCommand } from '../../src/github/command-handler.js';

describe('pull request command contracts', () => {
  it('parses a maintainer rerun command into a shared rerun intent', () => {
    expect(parsePullRequestCommand('/openreview rerun')).toEqual({
      kind: 'rerun',
    });
  });

  it('parses a focused review command with a path scope', () => {
    expect(parsePullRequestCommand('/openreview review path src/github/**')).toEqual({
      kind: 'review',
      path: 'src/github/**',
      precedence: 'command',
    });
  });

  it('rejects unsupported commands with a stable unsupported-command error', () => {
    expect(() => parsePullRequestCommand('/openreview dance now')).toThrowError(
      expect.objectContaining<Partial<PullRequestCommandError>>({
        code: 'UNSUPPORTED_REVIEW_COMMAND',
      }),
    );
  });
});
