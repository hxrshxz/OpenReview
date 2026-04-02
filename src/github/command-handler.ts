export interface PullRequestCommand {
  readonly kind: 'rerun' | 'review';
  readonly path?: string;
  readonly precedence?: 'command';
}

export class PullRequestCommandError extends Error {
  readonly code = 'UNSUPPORTED_REVIEW_COMMAND';

  constructor(message = 'Unsupported review command') {
    super(message);
    this.name = 'PullRequestCommandError';
  }
}

export function parsePullRequestCommand(body: string): PullRequestCommand {
  const trimmed = body.trim();

  if (/^\/openreview\s+rerun$/i.test(trimmed)) {
    return {
      kind: 'rerun',
    };
  }

  const reviewPathMatch = /^\/openreview\s+review\s+path\s+(.+)$/i.exec(trimmed);
  const path = reviewPathMatch?.[1]?.trim();
  if (path) {
    return {
      kind: 'review',
      path,
      precedence: 'command',
    };
  }

  throw new PullRequestCommandError();
}
