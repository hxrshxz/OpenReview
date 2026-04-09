import type { RepoIndexNode } from '../review/contracts.js';

export interface OrderedFile {
  readonly path: string;
  readonly group: string;
  readonly priority: number;
  readonly addedLines: number;
  readonly deletedLines: number;
}

interface InputFile {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

interface RankedRepoIndexNode extends RepoIndexNode {
  readonly imports?: readonly string[];
}

export interface RepoFileCoChangeScore {
  readonly path: string;
  readonly score: number;
}

export function rankCodebaseContextNodes(options: {
  readonly candidates: readonly RepoIndexNode[];
  readonly changedPaths: readonly string[];
  readonly coChangeScores?: readonly RepoFileCoChangeScore[] | Record<string, number>;
}): RepoIndexNode[] {
  const changedSet = new Set(options.changedPaths);
  const coChangeMap = Array.isArray(options.coChangeScores)
    ? new Map(options.coChangeScores.map((entry) => [entry.path, entry.score]))
    : new Map(Object.entries(options.coChangeScores ?? {}));
  const changedNodes = new Map<string, RankedRepoIndexNode>();

  for (const candidate of options.candidates) {
    if (changedSet.has(candidate.path)) {
      changedNodes.set(candidate.path, candidate as RankedRepoIndexNode);
    }
  }

  return (
    [...options.candidates]
      .map((candidate, traversalIndex) => {
        const node = candidate as RankedRepoIndexNode;
        const isDirectMatch = changedSet.has(node.path);
        const isParentOrChild = options.changedPaths.some(
          (changedPath) =>
            changedPath.startsWith(`${node.path}/`) || node.path.startsWith(`${changedPath}/`),
        );
        const importNeighbor = options.changedPaths.some((changedPath) => {
          const changedNode = changedNodes.get(changedPath);
          return (
            changedNode?.imports?.includes(node.path) === true ||
            node.imports?.includes(changedPath) === true
          );
        });

        const score =
          (isDirectMatch ? 1000 : 0) +
          (isParentOrChild ? 120 : 0) +
          (node.type === 'file' ? 40 : 0) +
          (importNeighbor ? 100 : 0) +
          (coChangeMap.get(node.path) ?? 0) * 10;

        return { node: candidate, score, traversalIndex };
      })
      // Traversal order is only the final tie-breaker so tree walk position does not dominate.
      .sort((a, b) => b.score - a.score || a.traversalIndex - b.traversalIndex)
      .map((entry) => entry.node)
  );
}

// ── Priority classification ────────────────────────────────────────

const PRIORITY_RULES: readonly {
  test: (segments: readonly string[], basename: string) => boolean;
  priority: number;
}[] = [
  // Priority 5 — tests (checked early so test files inside src/ don't match Priority 1)
  {
    test: (_segments, basename) =>
      /\.(test|spec)\./i.test(basename) ||
      _segments.some((s) => s === 'tests' || s === '__tests__'),
    priority: 5,
  },
  // Priority 1 — business / domain logic
  {
    test: (segments) =>
      segments.length >= 2 &&
      ['src', 'lib', 'app'].includes(segments[0]!) &&
      ![
        'routes',
        'controllers',
        'api',
        'handlers',
        'models',
        'schema',
        'migrations',
        'db',
        'utils',
        'helpers',
        'shared',
        'common',
      ].includes(segments[1]!),
    priority: 1,
  },
  // Priority 2 — API routes / handlers
  {
    test: (segments) =>
      segments.some((s) => ['routes', 'controllers', 'api', 'handlers'].includes(s)),
    priority: 2,
  },
  // Priority 3 — database / storage
  {
    test: (segments) => segments.some((s) => ['models', 'schema', 'migrations', 'db'].includes(s)),
    priority: 3,
  },
  // Priority 4 — utilities / helpers
  {
    test: (segments) => segments.some((s) => ['utils', 'helpers', 'shared', 'common'].includes(s)),
    priority: 4,
  },
  // Priority 6 — config files
  {
    test: (_segments, basename) =>
      /\.config\./i.test(basename) ||
      /^\.env/i.test(basename) ||
      /^tsconfig/i.test(basename) ||
      basename === 'package.json' ||
      /^Dockerfile$/i.test(basename) ||
      /^docker-compose/i.test(basename),
    priority: 6,
  },
  // Priority 7 — documentation
  {
    test: (segments, basename) =>
      /\.md$/i.test(basename) || /^README/i.test(basename) || segments.some((s) => s === 'docs'),
    priority: 7,
  },
];

function classifyPriority(segments: readonly string[], basename: string): number {
  for (const rule of PRIORITY_RULES) {
    if (rule.test(segments, basename)) {
      return rule.priority;
    }
  }
  return 8; // everything else
}

// ── Grouping ───────────────────────────────────────────────────────

const COMMON_PREFIXES = new Set(['src', 'lib', 'app', 'tests', 'test', '__tests__']);

/**
 * Derive a short group name for a file path.
 *
 * 1. Strip common prefixes (src/, lib/, app/, tests/) to find the first
 *    "meaningful" directory segment.
 * 2. For test files, attempt to match the corresponding source group.
 * 3. Root-level files (no directory) get the group "root".
 */
function deriveGroup(segments: readonly string[], basename: string): string {
  // Find first meaningful directory segment after common prefixes.
  const meaningful = findMeaningfulSegment(segments);
  if (meaningful !== undefined) {
    return meaningful;
  }

  // Root-level file — use the file stem (name without extensions).
  const stem = basename.replace(/\..+$/, '');

  // For test files at root, try to strip test/spec suffix to group with source.
  const sourceMatch = stem.replace(/[._-]?(test|spec)$/i, '');
  if (sourceMatch !== stem && sourceMatch.length > 0) {
    return sourceMatch;
  }

  return stem.length > 0 ? stem : 'root';
}

function findMeaningfulSegment(segments: readonly string[]): string | undefined {
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    if (!COMMON_PREFIXES.has(seg)) {
      return seg;
    }
    // If a common prefix is followed by a non-common segment that is a directory
    // (i.e. not the last segment), use it.
    if (i + 1 < segments.length - 1) {
      const next = segments[i + 1]!;
      if (!COMMON_PREFIXES.has(next)) {
        return next;
      }
    }
  }
  return undefined;
}

/**
 * For test files, attempt to derive the source group name so test files
 * cluster with their corresponding source files.
 */
function resolveTestGroup(segments: readonly string[], basename: string): string {
  const baseGroup = deriveGroup(segments, basename);

  // If the group itself looks like a test directory, try one more level.
  if (['tests', 'test', '__tests__'].includes(baseGroup)) {
    // Look for a deeper meaningful segment.
    const deeper = segments.filter((s) => !COMMON_PREFIXES.has(s) && s !== basename);
    if (deeper.length > 0) {
      return deeper[0]!;
    }
    // Last resort: strip test/spec from filename stem.
    const stem = basename.replace(/\..+$/, '').replace(/[._-]?(test|spec)$/i, '');
    return stem.length > 0 ? stem : 'root';
  }

  return baseGroup;
}

// ── Public API ─────────────────────────────────────────────────────

export function orderFilesForReview(files: readonly InputFile[]): OrderedFile[] {
  const isTestFile = (segments: readonly string[], basename: string): boolean =>
    /\.(test|spec)\./i.test(basename) || segments.some((s) => s === 'tests' || s === '__tests__');

  const ordered: OrderedFile[] = files.map((file) => {
    const segments = file.path.split('/');
    const basename = segments.at(-1) ?? file.path;
    const priority = classifyPriority(segments, basename);
    const group = isTestFile(segments, basename)
      ? resolveTestGroup(segments, basename)
      : deriveGroup(segments, basename);

    return {
      path: file.path,
      group,
      priority,
      addedLines: file.additions,
      deletedLines: file.deletions,
    };
  });

  // Sort: priority ascending, then additions descending (more new logic first).
  ordered.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    // Within the same priority, keep same group together.
    if (a.group !== b.group) return a.group.localeCompare(b.group);
    // Within the same group, more additions first.
    return b.addedLines - a.addedLines;
  });

  return ordered;
}
