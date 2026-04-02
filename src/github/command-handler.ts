export interface PullRequestCommand {
  readonly kind: 'rerun' | 'review';
  readonly path?: string;
}

export class PullRequestCommandError extends Error {
  readonly code = 'UNSUPPORTED_REVIEW_COMMAND';

  constructor(message = 'Unsupported review command') {
    super(message);
    this.name = 'PullRequestCommandError';
  }
}

export function parsePullRequestCommand(_body: string): PullRequestCommand {
  throw new Error('S02_COMMAND_HANDLER_NOT_IMPLEMENTED');
}
