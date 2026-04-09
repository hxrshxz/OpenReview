import type { RepoIndexNode, RepoIndexRecord } from '../review/contracts.js';
import { rankCodebaseContextNodes, type RepoFileCoChangeScore } from '../shared/file-ordering.js';

export interface IndexRetrievalResult {
  readonly relevantNodes: readonly RepoIndexNode[];
  readonly indexStatus: 'ready' | 'stale' | 'missing';
  readonly headSha: string;
  readonly diagnostics: {
    readonly nodeCount: number;
    readonly matchedPaths: number;
    readonly indexAge?: string;
  };
}

const DEFAULT_MAX_NODES = 50;

const EMPTY_RESULT: IndexRetrievalResult = {
  relevantNodes: [],
  indexStatus: 'missing',
  headSha: '',
  diagnostics: { nodeCount: 0, matchedPaths: 0 },
};

/** Extract the parent directory path from a file path. */
export function getParentPath(filePath: string): string {
  const lastSlash = filePath.lastIndexOf('/');
  return lastSlash === -1 ? '' : filePath.slice(0, lastSlash);
}

/** Collect sibling file nodes from a directory node, excluding the target path. */
export function collectSiblings(
  directoryNode: RepoIndexNode,
  excludePath: string,
): readonly RepoIndexNode[] {
  if (!directoryNode.children) return [];
  return directoryNode.children.filter(
    (child) => child.type === 'file' && child.path !== excludePath,
  );
}

/** Walk the index tree and collect direct matches, parent dirs, and sibling files. */
export function findMatchingNodes(
  root: RepoIndexNode,
  changedPaths: ReadonlySet<string>,
  parentDirs: ReadonlySet<string>,
): RepoIndexNode[] {
  const results: RepoIndexNode[] = [];

  function walk(node: RepoIndexNode): boolean {
    const isDirectMatch = changedPaths.has(node.path);
    const isParentDir = node.type === 'directory' && parentDirs.has(node.path);

    if (isDirectMatch) {
      results.push(node);
      return true;
    }

    if (isParentDir) {
      results.push(node);
      // Also collect sibling files from this directory
      for (const sibling of collectSiblings(node, '')) {
        if (!changedPaths.has(sibling.path)) {
          results.push(sibling);
        }
      }
    }

    // Recurse into children to find deeper matches
    if (node.children) {
      let hasChildMatch = false;
      for (const child of node.children) {
        if (walk(child)) hasChildMatch = true;
      }
      return hasChildMatch;
    }

    return false;
  }

  walk(root);
  return results;
}

function collectNodesByPath(root: RepoIndexNode): Map<string, RepoIndexNode> {
  const nodes = new Map<string, RepoIndexNode>();

  function walk(node: RepoIndexNode): void {
    nodes.set(node.path, node);
    for (const child of node.children ?? []) {
      walk(child);
    }
  }

  walk(root);
  return nodes;
}

function collectImportNeighbors(
  root: RepoIndexNode,
  changedPaths: readonly string[],
  knownPaths: ReadonlySet<string>,
): RepoIndexNode[] {
  const nodesByPath = collectNodesByPath(root);
  const neighbors: RepoIndexNode[] = [];
  const changedSet = new Set(changedPaths);

  for (const changedPath of changedPaths) {
    const changedNode = nodesByPath.get(changedPath);
    for (const importPath of changedNode?.imports ?? []) {
      if (knownPaths.has(importPath)) {
        continue;
      }
      const importNode = nodesByPath.get(importPath);
      if (importNode) {
        neighbors.push(importNode);
      }
    }
  }

  for (const node of nodesByPath.values()) {
    if (knownPaths.has(node.path) || changedSet.has(node.path)) {
      continue;
    }
    if (node.imports?.some((importPath) => changedSet.has(importPath))) {
      neighbors.push(node);
    }
  }

  return neighbors;
}

/** Retrieve relevant codebase context from a pre-built index tree. */
export function retrieveRelevantContext(options: {
  readonly indexRecord: RepoIndexRecord | null;
  readonly changedPaths: readonly string[];
  readonly currentHeadSha: string;
  readonly maxNodes?: number | undefined;
  readonly coChangeScores?: readonly RepoFileCoChangeScore[];
}): IndexRetrievalResult {
  const { indexRecord, changedPaths, currentHeadSha } = options;
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;

  if (!indexRecord || indexRecord.status !== 'ready') {
    return { ...EMPTY_RESULT, headSha: indexRecord?.headSha ?? '' };
  }

  const indexStatus: 'ready' | 'stale' = indexRecord.headSha === currentHeadSha ? 'ready' : 'stale';

  let tree: RepoIndexNode;
  try {
    tree = JSON.parse(indexRecord.treeJson) as RepoIndexNode;
  } catch {
    return {
      ...EMPTY_RESULT,
      headSha: indexRecord.headSha,
      diagnostics: {
        nodeCount: indexRecord.nodeCount,
        matchedPaths: 0,
        indexAge: indexRecord.createdAt,
      },
    };
  }

  const changedSet = new Set(changedPaths);
  const parentDirs = new Set(changedPaths.map(getParentPath).filter(Boolean));

  const matched = findMatchingNodes(tree, changedSet, parentDirs);
  const matchedPaths = new Set(matched.map((node) => node.path));
  matched.push(...collectImportNeighbors(tree, changedPaths, matchedPaths));

  // Deduplicate by path (parent walk + sibling collection may overlap)
  const seen = new Set<string>();
  const unique: RepoIndexNode[] = [];
  for (const node of matched) {
    if (!seen.has(node.path)) {
      seen.add(node.path);
      unique.push(node);
    }
  }

  const ranked = rankCodebaseContextNodes({
    candidates: unique,
    changedPaths,
    ...(options.coChangeScores ? { coChangeScores: options.coChangeScores } : {}),
  });

  const limited = ranked.slice(0, maxNodes);
  const matchedDirectCount = limited.filter((n) => changedSet.has(n.path)).length;

  return {
    relevantNodes: limited,
    indexStatus,
    headSha: indexRecord.headSha,
    diagnostics: {
      nodeCount: indexRecord.nodeCount,
      matchedPaths: matchedDirectCount,
      indexAge: indexRecord.createdAt,
    },
  };
}
