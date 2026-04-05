export interface OpenReviewCliArgs {
  readonly target: { mode: 'staged' | 'worktree' | 'committed' | 'all'; baseRef?: string };
  readonly cwd?: string;
  readonly format?: ReviewOutputFormat;
}

export type ReviewOutputFormat = 'text' | 'json' | 'agent';

export interface ReviewCommandOptions {
  readonly staged?: boolean;
  readonly worktree?: boolean;
  readonly committed?: boolean;
  readonly all?: boolean;
  readonly base?: string;
  readonly cwd?: string;
  readonly format?: ReviewOutputFormat | string;
}

export class ReviewUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviewUsageError';
  }
}

export function isReviewUsageError(error: unknown): error is ReviewUsageError {
  return error instanceof ReviewUsageError;
}

export function parseOpenReviewCliArgs(input: string[] | ReviewCommandOptions): OpenReviewCliArgs {
  const options = Array.isArray(input) ? parseRawCliArgs(input) : input;

  const parsedFormat = normalizeFormat(options.format);

  if (options.staged) {
    return {
      target: { mode: 'staged' },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
    };
  }

  if (options.worktree) {
    return {
      target: { mode: 'worktree' },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
    };
  }

  if (options.committed) {
    return {
      target: { mode: 'committed', ...(options.base ? { baseRef: options.base } : {}) },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
    };
  }

  if (options.all) {
    return {
      target: { mode: 'all', ...(options.base ? { baseRef: options.base } : {}) },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
    };
  }

  return {
    target: { mode: 'staged' },
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(parsedFormat ? { format: parsedFormat } : {}),
  };
}

export function validateReviewCommandOptions(options: ReviewCommandOptions): void {
  const format = normalizeFormat(options.format);

  if (options.format && !format) {
    throw new ReviewUsageError(
      `Invalid --format value: ${options.format}. Allowed values: text, json, agent.`,
    );
  }

  const selectedTargets = [
    options.staged,
    options.worktree,
    options.committed,
    options.all,
  ].filter(Boolean).length;

  if (selectedTargets !== 1) {
    if (options.base && selectedTargets === 0) {
      throw new ReviewUsageError(
        'Choose exactly one review scope. Use --committed --base <ref> or --all --base <ref>.',
      );
    }

    throw new ReviewUsageError(
      'Choose exactly one review scope: --staged, --worktree, --committed --base <ref>, or --all --base <ref>.',
    );
  }

  if (options.base && !options.committed && !options.all) {
    throw new ReviewUsageError(
      '--base <ref> requires --committed or --all. Try: openreview review --committed --base main or openreview review --all --base origin/main.',
    );
  }

  if (options.committed && !options.base) {
    throw new ReviewUsageError(
      '--base <ref> is required for --committed. Try: openreview review --committed --base main',
    );
  }

  if (options.all && !options.base) {
    throw new ReviewUsageError(
      '--base <ref> is required for --all. Try: openreview review --all --base origin/main',
    );
  }
}

function parseRawCliArgs(args: string[]): ReviewCommandOptions {
  const cwdIndex = args.indexOf('--cwd');
  const baseIndex = args.indexOf('--base');
  const formatIndex = args.indexOf('--format');
  const base = baseIndex >= 0 ? args[baseIndex + 1] : undefined;
  const format = formatIndex >= 0 ? args[formatIndex + 1] : undefined;

  if (baseIndex >= 0 && (!base || base.startsWith('--'))) {
    throw new ReviewUsageError(
      'Missing value for --base <ref>. Try: openreview review --committed --base main',
    );
  }

  if (formatIndex >= 0 && (!format || format.startsWith('--'))) {
    throw new ReviewUsageError('Missing value for --format <format>. Allowed values: text, json, agent.');
  }

  return {
    staged: args.includes('--staged'),
    worktree: args.includes('--worktree'),
    committed: args.includes('--committed'),
    all: args.includes('--all'),
    ...(base ? { base } : {}),
    ...(cwdIndex >= 0 && args[cwdIndex + 1] ? { cwd: args[cwdIndex + 1] } : {}),
    ...(format ? { format } : {}),
  };
}

function normalizeFormat(format: ReviewCommandOptions['format']): ReviewOutputFormat | undefined {
  if (!format) {
    return undefined;
  }

  if (format === 'text' || format === 'json' || format === 'agent') {
    return format;
  }

  return undefined;
}
