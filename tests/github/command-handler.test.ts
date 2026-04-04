import { describe, expect, it } from 'vitest';

import {
  PullRequestCommandError,
  parsePullRequestCommand,
  parsePullRequestCommentIntent,
} from '../../src/github/command-handler.js';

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

  it.each([
    ['OpenReview, please explain the latest findings', 'explain'],
    ['@openreview can you summarize the review for me?', 'summarize'],
    ['@openreview, please rerun the review', 'rerun'],
    ['@openreview: summarize this', 'summarize'],
    ['OpenReview, please review this again for security issues', 'security'],
    ['@openreview please rerun the review', 'rerun'],
    ['OpenReview, please suppress this review comment thread', 'suppress'],
    ['OpenReview explain the latest findings', 'explain'],
    ['OpenReview summarize this', 'summarize'],
  ] as const)('parses the bounded freeform intent "%s"', (body, intent) => {
    expect(parsePullRequestCommentIntent(body)).toEqual({
      intent,
      precedence: 'comment',
    });
  });

  it('returns null for comments outside the bounded intent set', () => {
    expect(parsePullRequestCommentIntent('looks good to me')).toBeNull();
  });

  it.each([
    'I can explain the latest findings in standup',
    'security looks fine to me',
    'we should summarize this later',
    'I will rerun the benchmarks locally',
    'this thread should probably be suppressed eventually',
    'I think OpenReview should summarize this later',
    'OpenReview already did a security pass, please ignore',
    'OpenReview, security already passed',
    'OpenReview, the summary above looks right',
    'OpenReview rerun behavior seems flaky',
    'OpenReview, suppression is too aggressive',
    'OpenReview, can you tell me whether the security review already passed?',
     'OpenReview, can you tell me if the summary above looks right?',
     'OpenReview, can you explain whether the security review already passed?',
     'OpenReview, can you explain why the security review already passed?',
     'OpenReview, can you explain to me whether the security review already passed?',
     'OpenReview, could you summarize whether the review already passed?',
     '@openreview summarize for me whether this already passed',
     '@openreview, can you review whether security already passed?',
     'OpenReview, would you review how security passed?',
     'OpenReview, would you review if security already passed?',
     'OpenReview, security review already passed?',
     'OpenReview, can you do a security review whether this already passed?',
     'Could you summarize this for the team?',
     'Would you rerun this once CI settles?',
  ])('does not match ordinary discussion that merely contains a keyword: "%s"', (body) => {
    expect(parsePullRequestCommentIntent(body)).toBeNull();
  });

  it.each([
    "don't rerun this yet",
    'do not explain anything yet',
    'please do not summarize the review',
    'do not review this for security yet',
    'no need to suppress this thread',
    'can you not rerun this yet?',
    'could you not summarize this?',
  ])('does not match negated phrasing: "%s"', (body) => {
    expect(parsePullRequestCommentIntent(body)).toBeNull();
  });
});
