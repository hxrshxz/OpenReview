import type { RepoIndexNode } from '../review/contracts.js';
import { getDefaultExclusionDecision } from '../shared/file-filters.js';

/* GitHub tree client abstraction */

export interface GitHubTreeEntry {
  readonly path: string;
  readonly type: 'blob' | 'tree';
  readonly size?: number;
}

export interface GitHubTreeClient {
  getTree(owner: string, repo: string, sha: string): Promise<GitHubTreeEntry[]>;
  getFileContent(owner: string, repo: string, path: string, ref: string): Promise<string>;
}

/* LLM summarizer abstraction */

export interface TreeSummarizer {
  summarizeFile(path: string, content: string): Promise<string>;
  summarizeDirectory(path: string, childSummaries: readonly string[]): Promise<string>;
}

/* Default exclude patterns */

export const DEFAULT_EXCLUDE_PATTERNS: readonly string[] = [
  'node_modules',
  '.git',
  'dist',
  'build',
  'vendor',
  '.next',
  '.nuxt',
  'coverage',
  '__pycache__',
  '.tox',
  '.venv',
  'venv',
  'target',
];

/* Helpers */

const FILE_BATCH_SIZE = 10;

export function matchesExcludePattern(path: string, patterns: readonly string[]): boolean {
  const segments = path.split('/');
  return patterns.some((pattern) => segments.some((seg) => seg === pattern));
}

export function countNodes(node: RepoIndexNode): number {
  let count = 1;
  if (node.children) {
    for (const child of node.children) {
      count += countNodes(child);
    }
  }
  return count;
}

/* Internal mutable tree */

interface MutableNode {
  path: string;
  type: 'directory' | 'file' | 'symbol';
  summary?: string;
  imports?: string[];
  children?: MutableNode[];
}

function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join('/');
}

const IMPORT_CANDIDATE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'] as const;

function buildImportCandidates(resolved: string, importerExtension?: string): string[] {
  const candidates = new Set<string>();

  if (/\.[a-z0-9]+$/i.test(resolved)) {
    candidates.add(resolved);
  } else {
    if (importerExtension) {
      candidates.add(`${resolved}${importerExtension}`);
    }
    for (const extension of IMPORT_CANDIDATE_EXTENSIONS) {
      candidates.add(`${resolved}${extension}`);
    }
    for (const extension of IMPORT_CANDIDATE_EXTENSIONS) {
      candidates.add(`${resolved}/index${extension}`);
    }
  }

  return [...candidates];
}

function resolveImportPath(
  filePath: string,
  specifier: string,
  knownPaths: ReadonlySet<string>,
): string | null {
  if (!specifier.startsWith('.')) {
    return null;
  }

  const parentPath = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
  const resolved = normalizePath(parentPath ? `${parentPath}/${specifier}` : specifier);
  if (!resolved) {
    return null;
  }

  const importerExtension = filePath.match(/\.[a-z0-9]+$/i)?.[0];
  for (const candidate of buildImportCandidates(resolved, importerExtension)) {
    if (knownPaths.has(candidate)) {
      return candidate;
    }
  }

  const fallbackCandidates = buildImportCandidates(resolved, importerExtension);
  return fallbackCandidates[0] ?? null;
}

function extractImports(
  filePath: string,
  content: string,
  knownPaths: ReadonlySet<string>,
): string[] {
  const matches = content.matchAll(
    /(?:import\s+(?:[^'";]+\s+from\s+)?|export\s+[^'";]+\s+from\s+|import\s*\(|require\s*\()['"]([^'"]+)['"]/g,
  );
  const imports = new Set<string>();

  for (const match of matches) {
    const resolved = resolveImportPath(filePath, match[1] ?? '', knownPaths);
    if (resolved) {
      imports.add(resolved);
    }
  }

  return [...imports];
}

function ensureDirectory(dirs: Map<string, MutableNode>, dirPath: string): MutableNode {
  const existing = dirs.get(dirPath);
  if (existing) return existing;

  const node: MutableNode = { path: dirPath, type: 'directory', children: [] };
  dirs.set(dirPath, node);

  const parentPath = dirPath.includes('/') ? dirPath.slice(0, dirPath.lastIndexOf('/')) : '';
  const parent = ensureDirectory(dirs, parentPath);
  parent.children!.push(node);
  return node;
}

function buildHierarchy(entries: GitHubTreeEntry[]): {
  root: MutableNode;
  fileNodes: MutableNode[];
} {
  const dirs = new Map<string, MutableNode>();
  const root: MutableNode = { path: '', type: 'directory', children: [] };
  dirs.set('', root);

  const fileNodes: MutableNode[] = [];

  for (const entry of entries) {
    if (entry.type === 'tree') {
      ensureDirectory(dirs, entry.path);
      continue;
    }
    const fileNode: MutableNode = { path: entry.path, type: 'file' };
    fileNodes.push(fileNode);

    const parentPath = entry.path.includes('/')
      ? entry.path.slice(0, entry.path.lastIndexOf('/'))
      : '';
    ensureDirectory(dirs, parentPath).children!.push(fileNode);
  }

  return { root, fileNodes };
}

/* Batch processing */

async function processBatches<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batchResults = await Promise.all(items.slice(i, i + batchSize).map(fn));
    results.push(...batchResults);
  }
  return results;
}

/* Bottom-up directory summarization */

async function summarizeTree(node: MutableNode, summarizer: TreeSummarizer): Promise<void> {
  if (!node.children || node.children.length === 0) return;

  for (const child of node.children) {
    if (child.type === 'directory') {
      await summarizeTree(child, summarizer);
    }
  }

  const childSummaries = node.children
    .map((c) => c.summary)
    .filter((s): s is string => s !== undefined);

  if (childSummaries.length > 0 && node.path !== '') {
    node.summary = await summarizer.summarizeDirectory(node.path, childSummaries);
  }
}

/* Freeze mutable tree into readonly RepoIndexNode */

function freezeNode(node: MutableNode): RepoIndexNode {
  const result: {
    path: string;
    type: 'directory' | 'file' | 'symbol';
    summary?: string;
    imports?: readonly string[];
    children?: RepoIndexNode[];
  } = { path: node.path, type: node.type };

  if (node.summary !== undefined) result.summary = node.summary;
  if (node.imports && node.imports.length > 0) result.imports = node.imports;
  if (node.children && node.children.length > 0) {
    result.children = node.children.map(freezeNode);
  }
  return result as RepoIndexNode;
}

/* Main entry point */

export async function buildRepoTree(options: {
  readonly client: GitHubTreeClient;
  readonly summarizer: TreeSummarizer;
  readonly owner: string;
  readonly repo: string;
  readonly sha: string;
  readonly maxFiles?: number;
  readonly maxFileSize?: number;
  readonly excludePatterns?: readonly string[];
}): Promise<{ tree: RepoIndexNode; nodeCount: number }> {
  const maxFiles = options.maxFiles ?? 500;
  const maxFileSize = options.maxFileSize ?? 100_000;
  const excludePatterns = options.excludePatterns ?? DEFAULT_EXCLUDE_PATTERNS;

  const rawEntries = await options.client.getTree(options.owner, options.repo, options.sha);

  const filtered = rawEntries.filter(
    (e) =>
      !matchesExcludePattern(e.path, excludePatterns) &&
      getDefaultExclusionDecision({
        filePath: e.path,
        ...(typeof e.size === 'number' ? { fileSizeBytes: e.size } : {}),
      }).include &&
      (e.type === 'tree' || e.size === undefined || e.size <= maxFileSize),
  );

  const blobs = filtered.filter((e) => e.type === 'blob');
  const capped = blobs.length > maxFiles ? filtered.slice(0, maxFiles) : filtered;
  const { root, fileNodes } = buildHierarchy(capped);
  const knownPaths = new Set(fileNodes.map((node) => node.path));

  await processBatches(fileNodes, FILE_BATCH_SIZE, async (fileNode) => {
    const content = await options.client.getFileContent(
      options.owner,
      options.repo,
      fileNode.path,
      options.sha,
    );
    fileNode.imports = extractImports(fileNode.path, content, knownPaths);
    fileNode.summary = await options.summarizer.summarizeFile(fileNode.path, content);
  });

  await summarizeTree(root, options.summarizer);

  const tree = freezeNode(root);
  return { tree, nodeCount: countNodes(tree) };
}
