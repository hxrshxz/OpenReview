import { z } from 'zod';

const repoReviewConfigSchema = z.object({
  instructions: z.string().min(1).optional(),
  security: z.object({
    mode: z.enum(['standard', 'security']).optional(),
  }).optional(),
  paths: z.object({
    include: z.array(z.string().min(1)).optional(),
    exclude: z.array(z.string().min(1)).optional(),
  }).optional(),
  triggers: z.object({
    automatic: z.boolean().default(true),
    commands: z.boolean().default(true),
  }).optional(),
  limits: z.object({
    maxFiles: z.number().int().positive().optional(),
    maxDiffLines: z.number().int().positive().optional(),
    maxComments: z.number().int().positive().optional(),
  }).optional(),
});

export interface RepoReviewConfig {
  readonly instructions?: string;
  readonly security?: {
    readonly mode?: 'standard' | 'security';
  };
  readonly paths?: {
    readonly include?: readonly string[];
    readonly exclude?: readonly string[];
  };
  readonly triggers?: {
    readonly automatic?: boolean;
    readonly commands?: boolean;
  };
  readonly limits?: {
    readonly maxFiles?: number;
    readonly maxDiffLines?: number;
    readonly maxComments?: number;
  };
}

export class RepoConfigValidationError extends Error {
  readonly code = 'REPO_CONFIG_INVALID';
  readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(issues: ReadonlyArray<{ path: string; message: string }>) {
    super('Repository review config failed validation');
    this.name = 'RepoConfigValidationError';
    this.issues = issues;
  }
}

export function parseRepoReviewConfig(input: unknown): RepoReviewConfig {
  const parsed = repoReviewConfigSchema.safeParse(input);

  if (!parsed.success) {
    throw new RepoConfigValidationError(
      parsed.error.issues.map((issue) => ({
        path: issue.path.join('.') || 'root',
        message: issue.message,
      })),
    );
  }

  return {
    ...(parsed.data.instructions ? { instructions: parsed.data.instructions } : {}),
    ...(parsed.data.security?.mode ? { security: { mode: parsed.data.security.mode } } : {}),
    ...(parsed.data.paths
      ? {
          paths: {
            ...(parsed.data.paths.include ? { include: parsed.data.paths.include } : {}),
            ...(parsed.data.paths.exclude ? { exclude: parsed.data.paths.exclude } : {}),
          },
        }
      : {}),
    ...(parsed.data.triggers
      ? {
          triggers: {
            automatic: parsed.data.triggers.automatic,
            commands: parsed.data.triggers.commands,
          },
        }
      : {}),
    ...(parsed.data.limits
      ? {
          limits: {
            ...(typeof parsed.data.limits.maxFiles === 'number' ? { maxFiles: parsed.data.limits.maxFiles } : {}),
            ...(typeof parsed.data.limits.maxDiffLines === 'number'
              ? { maxDiffLines: parsed.data.limits.maxDiffLines }
              : {}),
            ...(typeof parsed.data.limits.maxComments === 'number'
              ? { maxComments: parsed.data.limits.maxComments }
              : {}),
          },
        }
      : {}),
  };
}

export function isRepoPathIncluded(path: string, config: RepoReviewConfig | undefined): boolean {
  const include = config?.paths?.include;
  const exclude = config?.paths?.exclude;

  if (include && include.length > 0 && !include.some((pattern) => matchesPattern(path, pattern))) {
    return false;
  }

  if (exclude && exclude.some((pattern) => matchesPattern(path, pattern))) {
    return false;
  }

  return true;
}

function matchesPattern(path: string, pattern: string): boolean {
  const doubleStarToken = '__DOUBLE_STAR__';
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const normalized = escaped
    .replace(/\*\*/g, doubleStarToken)
    .replace(/\*/g, '[^/]*')
    .replace(doubleStarToken, '.*');
  const regex = new RegExp(`^${normalized}$`);
  return regex.test(path);
}
