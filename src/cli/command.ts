import type { ReviewSeverity } from '../review/contracts.js';

export interface OpenReviewCliArgs {
  readonly target: { mode: 'staged' | 'worktree' | 'committed' | 'all'; baseRef?: string };
  readonly cwd?: string;
  readonly format?: ReviewOutputFormat;
  readonly severity?: ReviewSeverity;
  readonly failOn?: ReviewSeverity;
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
  readonly severity?: string;
  readonly failOn?: string;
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
  const parsedSeverity = normalizeSeverity(options.severity);
  const parsedFailOn = normalizeSeverity(options.failOn);

  if (options.staged) {
    return {
      target: { mode: 'staged' },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
      ...(parsedSeverity ? { severity: parsedSeverity } : {}),
      ...(parsedFailOn ? { failOn: parsedFailOn } : {}),
    };
  }

  if (options.worktree) {
    return {
      target: { mode: 'worktree' },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
      ...(parsedSeverity ? { severity: parsedSeverity } : {}),
      ...(parsedFailOn ? { failOn: parsedFailOn } : {}),
    };
  }

  if (options.committed) {
    return {
      target: { mode: 'committed', ...(options.base ? { baseRef: options.base } : {}) },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
      ...(parsedSeverity ? { severity: parsedSeverity } : {}),
      ...(parsedFailOn ? { failOn: parsedFailOn } : {}),
    };
  }

  if (options.all) {
    return {
      target: { mode: 'all', ...(options.base ? { baseRef: options.base } : {}) },
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(parsedFormat ? { format: parsedFormat } : {}),
      ...(parsedSeverity ? { severity: parsedSeverity } : {}),
      ...(parsedFailOn ? { failOn: parsedFailOn } : {}),
    };
  }

  return {
    target: { mode: 'staged' },
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(parsedFormat ? { format: parsedFormat } : {}),
    ...(parsedSeverity ? { severity: parsedSeverity } : {}),
    ...(parsedFailOn ? { failOn: parsedFailOn } : {}),
  };
}

export function validateReviewCommandOptions(options: ReviewCommandOptions): void {
  const format = normalizeFormat(options.format);

  if (options.format && !format) {
    throw new ReviewUsageError(
      `Invalid --format value: ${options.format}. Allowed values: text, json, agent.`,
    );
  }

  if (options.severity && !normalizeSeverity(options.severity)) {
    throw new ReviewUsageError(
      `Invalid --severity value: ${options.severity}. Allowed values: critical, high, medium, low, nit.`,
    );
  }

  if (options.failOn && !normalizeSeverity(options.failOn)) {
    throw new ReviewUsageError(
      `Invalid --fail-on value: ${options.failOn}. Allowed values: critical, high, medium, low, nit.`,
    );
  }

  const selectedTargets = [options.staged, options.worktree, options.committed, options.all].filter(
    Boolean,
  ).length;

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
      '--base <ref> requires --committed or --all. Try: openrev review --committed --base main or openrev review --all --base origin/main.',
    );
  }

  if (options.committed && !options.base) {
    throw new ReviewUsageError(
      '--base <ref> is required for --committed. Try: openrev review --committed --base main',
    );
  }

  if (options.all && !options.base) {
    throw new ReviewUsageError(
      '--base <ref> is required for --all. Try: openrev review --all --base origin/main',
    );
  }
}

function parseRawCliArgs(args: string[]): ReviewCommandOptions {
  const cwdIndex = args.indexOf('--cwd');
  const baseIndex = args.indexOf('--base');
  const formatIndex = args.indexOf('--format');
  const severityIndex = args.indexOf('--severity');
  const failOnIndex = args.indexOf('--fail-on');
  const base = baseIndex >= 0 ? args[baseIndex + 1] : undefined;
  const format = formatIndex >= 0 ? args[formatIndex + 1] : undefined;
  const severity = severityIndex >= 0 ? args[severityIndex + 1] : undefined;
  const failOnValue = failOnIndex >= 0 ? args[failOnIndex + 1] : undefined;

  if (baseIndex >= 0 && (!base || base.startsWith('--'))) {
    throw new ReviewUsageError(
      'Missing value for --base <ref>. Try: openrev review --committed --base main',
    );
  }

  if (formatIndex >= 0 && (!format || format.startsWith('--'))) {
    throw new ReviewUsageError(
      'Missing value for --format <format>. Allowed values: text, json, agent.',
    );
  }

  return {
    staged: args.includes('--staged'),
    worktree: args.includes('--worktree'),
    committed: args.includes('--committed'),
    all: args.includes('--all'),
    ...(base ? { base } : {}),
    ...(cwdIndex >= 0 && args[cwdIndex + 1] ? { cwd: args[cwdIndex + 1] } : {}),
    ...(format ? { format } : {}),
    ...(severity ? { severity } : {}),
    ...(failOnValue ? { failOn: failOnValue } : {}),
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

const VALID_SEVERITIES = new Set(['critical', 'high', 'medium', 'low', 'nit']);

function normalizeSeverity(value: string | undefined): ReviewSeverity | undefined {
  if (!value) return undefined;
  const lower = value.toLowerCase();
  return VALID_SEVERITIES.has(lower) ? (lower as ReviewSeverity) : undefined;
}
