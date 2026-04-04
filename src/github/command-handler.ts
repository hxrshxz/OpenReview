export type ReviewFeedbackType = 'false_positive' | 'accepted_risk' | 'ignore' | 'helpful' | 'not_helpful';

export type PullRequestCommand =
  | {
      readonly kind: 'rerun';
    }
  | {
      readonly kind: 'review';
      readonly path: string;
      readonly precedence: 'command';
    }
  | {
      readonly kind: 'feedback';
      readonly feedbackType: ReviewFeedbackType;
      readonly reason: string;
      readonly path?: string;
      readonly line?: number;
      readonly precedence: 'command';
    }
  | {
      readonly kind: 'index';
    };

export type PullRequestCommentIntentName = 'explain' | 'summarize' | 'security' | 'rerun' | 'suppress';

export interface PullRequestCommentIntent {
  readonly intent: PullRequestCommentIntentName;
  readonly precedence: 'comment';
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

  if (/^\/openreview\s+index$/i.test(trimmed)) {
    return {
      kind: 'index',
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

  const findingFeedbackMatch = /^\/openreview\s+feedback\s+(false-positive|accepted-risk|ignore)\s+path\s+(.+?)\s+line\s+(\d+)\s+reason\s+(.+)$/i.exec(trimmed);
  if (findingFeedbackMatch) {
    const rawType = findingFeedbackMatch[1];
    const findingPath = findingFeedbackMatch[2];
    const rawLine = findingFeedbackMatch[3];
    const reason = findingFeedbackMatch[4];

    if (!rawType || !findingPath || !rawLine || !reason) {
      throw new PullRequestCommandError();
    }

    const line = Number(rawLine);
    if (!Number.isInteger(line) || line <= 0) {
      throw new PullRequestCommandError();
    }

    return {
      kind: 'feedback',
      feedbackType: normalizeFeedbackType(rawType),
      path: findingPath.trim(),
      line,
      reason: reason.trim(),
      precedence: 'command',
    };
  }

  const reviewFeedbackMatch = /^\/openreview\s+feedback\s+(helpful|not-helpful)\s+reason\s+(.+)$/i.exec(trimmed);
  if (reviewFeedbackMatch) {
    const rawType = reviewFeedbackMatch[1];
    const reason = reviewFeedbackMatch[2];

    if (!rawType || !reason) {
      throw new PullRequestCommandError();
    }

    return {
      kind: 'feedback',
      feedbackType: normalizeFeedbackType(rawType),
      reason: reason.trim(),
      precedence: 'command',
    };
  }

  throw new PullRequestCommandError();
}

export function parsePullRequestCommentIntent(body: string): PullRequestCommentIntent | null {
  const normalized = body.trim().toLowerCase();

  if (normalized === '') {
    return null;
  }

  if (hasNegatedIntent(normalized)) {
    return null;
  }

  if (matchesRequestedIntent(normalized, ['explain', 'walk me through'])) {
    return {
      intent: 'explain',
      precedence: 'comment',
    };
  }

  if (matchesRequestedIntent(normalized, ['summary', 'summarize'])) {
    return {
      intent: 'summarize',
      precedence: 'comment',
    };
  }

  if (matchesRequestedIntent(normalized, ['security'])) {
    return {
      intent: 'security',
      precedence: 'comment',
    };
  }

  if (matchesRequestedIntent(normalized, ['rerun'])) {
    return {
      intent: 'rerun',
      precedence: 'comment',
    };
  }

  if (matchesRequestedIntent(normalized, ['suppress'])) {
    return {
      intent: 'suppress',
      precedence: 'comment',
    };
  }

  return null;
}

function hasNegatedIntent(body: string): boolean {
  return [
    /\bdon't\s+(?:please\s+)?(?:rerun|explain|summar(?:y|ize)|suppress|review this(?: again)?(?: for)?\s+security|security)\b/,
    /\bdo not\s+(?:please\s+)?(?:rerun|explain|summar(?:y|ize)|suppress|review this(?: again)?(?: for)?\s+security|security)\b/,
    /\bno need to\s+(?:rerun|explain|summar(?:y|ize)|suppress|review this(?: again)?(?: for)?\s+security|security)\b/,
    /\bplease do not\s+(?:rerun|explain|summar(?:y|ize)|suppress|review this(?: again)?(?: for)?\s+security|security)\b/,
    /\bcan you not\s+(?:rerun|explain|summar(?:y|ize)|suppress|review this(?: again)?(?: for)?\s+security|security)\b/,
    /\bcould you not\s+(?:rerun|explain|summar(?:y|ize)|suppress|review this(?: again)?(?: for)?\s+security|security)\b/,
  ].some((pattern) => pattern.test(body));
}

function matchesRequestedIntent(body: string, keywords: readonly string[]): boolean {
  const afterAddress = body.match(/^@openreview\b(?:\s*[:,]\s*|\s+)?(.*)$|^openreview\b(?:\s*[:,]\s*|\s+)(.*)$/)?.slice(1).find((value): value is string => typeof value === 'string');
  if (!afterAddress) {
    return false;
  }

  if (keywords.includes('explain')) {
    return [
      /^(?:please\s+)?(?:explain|walk me through)(?:\s+(?:this|it|this\s+finding|the\s+findings|these\s+findings|the\s+latest\s+findings|the\s+review))?[.!?]?$/,
      /^(?:can you|could you|would you)\s+(?:please\s+)?(?:explain|walk me through)(?:\s+(?:this|it|this\s+finding|the\s+findings|these\s+findings|the\s+latest\s+findings|the\s+review))?(?:\s+for\s+me)?[.!?]?$/,
    ].some((pattern) => pattern.test(afterAddress));
  }

  if (keywords.includes('summarize')) {
    return [
      /^(?:please\s+)?summarize(?:\s+(?:this|it|the\s+review|the\s+findings|the\s+latest\s+findings|this\s+pr|the\s+pr|the\s+changes))?(?:\s+for\s+me)?[.!?]?$/,
      /^(?:can you|could you|would you)\s+(?:please\s+)?summarize(?:\s+(?:this|it|the\s+review|the\s+findings|the\s+latest\s+findings|this\s+pr|the\s+pr|the\s+changes))?(?:\s+for\s+me)?[.!?]?$/,
    ].some((pattern) => pattern.test(afterAddress));
  }

  if (keywords.includes('rerun')) {
    return [
      /^(?:please\s+)?rerun(?:\s+(?:this|it|review|run|the\s+review))?[?.!]?$/,
      /^(?:can you|could you|would you)\s+(?:please\s+)?rerun(?:\s+(?:this|it|review|run|the\s+review))?[?.!]?$/,
    ].some((pattern) => pattern.test(afterAddress));
  }

  if (keywords.includes('suppress')) {
    return [
      /^(?:please\s+)?suppress(?:\s+(?:this|it|this\s+thread|this\s+comment|this\s+finding|this\s+review\s+comment\s+thread))?[.!?]?$/,
      /^(?:can you|could you|would you)\s+(?:please\s+)?suppress(?:\s+(?:this|it|this\s+thread|this\s+comment|this\s+finding|this\s+review\s+comment\s+thread))?[.!?]?$/,
    ].some((pattern) => pattern.test(afterAddress));
  }

  if (keywords.includes('security')) {
    return [
      /^(?:please\s+)?(?:(?:do\s+a\s+)?security\s+review(?:\s+of\s+(?:this|it|the\s+pr|the\s+changes))?|review(?:\s+(?:this|it|the\s+pr|the\s+changes))?(?:\s+again)?\s+for\s+security(?:\s+issues?)?)[.!?]?$/,
      /^(?:can you|could you|would you)\s+(?:please\s+)?(?:(?:do\s+a\s+)?security\s+review(?:\s+of\s+(?:this|it|the\s+pr|the\s+changes))?|review(?:\s+(?:this|it|the\s+pr|the\s+changes))?(?:\s+again)?\s+for\s+security(?:\s+issues?)?)[.!?]?$/,
    ].some((pattern) => pattern.test(afterAddress));
  }

  return false;
}

function normalizeFeedbackType(value: string): ReviewFeedbackType {
  switch (value.toLowerCase()) {
    case 'false-positive':
      return 'false_positive';
    case 'accepted-risk':
      return 'accepted_risk';
    case 'ignore':
      return 'ignore';
    case 'helpful':
      return 'helpful';
    case 'not-helpful':
      return 'not_helpful';
    default:
      throw new PullRequestCommandError();
  }
}
