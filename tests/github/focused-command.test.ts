import { describe, expect, it } from 'vitest';

import { parsePullRequestCommand } from '../../src/github/command-handler.js';

describe('focused command contracts', () => {
  it('captures a focused path override and marks it as higher precedence than repo include scope', () => {
    expect(parsePullRequestCommand('/openreview review path src/review/**')).toEqual({
      kind: 'review',
      path: 'src/review/**',
      precedence: 'command',
    });
  });
});
