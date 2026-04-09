/**
 * Expand diff hunks to enclosing function/class boundaries using tree-sitter.
 *
 * Falls back to unchanged ranges when tree-sitter is unavailable or parsing fails.
 * Caps expansion at 3× original hunk size (LAURA framework research).
 */

export interface DiffHunk {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
}

export interface ExpandedHunk {
  readonly path: string;
  readonly originalRange: { start: number; end: number };
  readonly expandedRange: { start: number; end: number };
  readonly enclosingSymbol?: string;
}

/** Maximum expansion ratio — from LAURA framework research. */
const MAX_EXPANSION_RATIO = 3;

/**
 * AST node types that represent enclosing scopes across supported languages.
 * These are the node types tree-sitter uses for function/class/method declarations.
 */
const ENCLOSING_NODE_TYPES = new Set([
  // Functions
  'function_declaration',
  'function_definition',
  'arrow_function',
  'method_definition',
  'function_item', // Rust
  'method_declaration', // Java
  // Classes
  'class_declaration',
  'class_definition',
  'interface_declaration',
  'type_alias_declaration',
  'impl_item', // Rust
  // Other scopes
  'export_statement', // TypeScript/JS
]);

/**
 * Minimal tree-sitter node interface — matches web-tree-sitter's SyntaxNode shape
 * without importing the package at the type level.
 */
export interface TSNode {
  readonly type: string;
  readonly startPosition: { row: number; column: number };
  readonly endPosition: { row: number; column: number };
  readonly childCount: number;
  child(index: number): TSNode | null;
  readonly namedChildCount: number;
  namedChild(index: number): TSNode | null;
}

/**
 * Minimal tree-sitter tree interface.
 */
export interface TSTree {
  readonly rootNode: TSNode;
}

/**
 * Minimal parser interface — matches what tree-sitter-loader.ts exposes.
 */
export interface TSParser {
  parse(input: string): TSTree;
}

/**
 * Expected shape of the getParserForFile function from tree-sitter-loader.
 * Returns null when the file's language is not supported.
 */
export type GetParserForFile = (filePath: string) => Promise<TSParser | null>;

/**
 * Dynamically load getParserForFile from the tree-sitter-loader module.
 * Returns null when the loader module is unavailable (tree-sitter not installed,
 * WASM binaries missing, etc.) so the caller can fall back gracefully.
 */
export async function loadGetParserForFile(): Promise<GetParserForFile | null> {
  try {
    const mod = (await import('../shared/tree-sitter-loader.js')) as {
      getParserForFile?: GetParserForFile;
    };
    return mod.getParserForFile ?? null;
  } catch {
    return null;
  }
}

/**
 * Expand diff hunks to their enclosing function/class boundaries using tree-sitter.
 * Falls back to original ranges when tree-sitter is unavailable or parsing fails.
 * Caps expansion at 3× original hunk size (from LAURA framework research).
 */
export async function expandDiffToFunctionBoundaries(
  hunks: readonly DiffHunk[],
  fileContents: ReadonlyMap<string, string>,
): Promise<ExpandedHunk[]> {
  if (hunks.length === 0) return [];

  const getParserForFile = await loadGetParserForFile();

  const results: ExpandedHunk[] = [];

  for (const hunk of hunks) {
    const content = fileContents.get(hunk.path);

    // No file content or no parser loader — pass through unchanged.
    if (content === undefined || getParserForFile === null) {
      results.push(makePassthroughHunk(hunk));
      continue;
    }

    let parser: TSParser | null;
    try {
      parser = await getParserForFile(hunk.path);
    } catch {
      parser = null;
    }

    if (parser === null) {
      results.push(makePassthroughHunk(hunk));
      continue;
    }

    let tree: TSTree;
    try {
      tree = parser.parse(content);
    } catch {
      results.push(makePassthroughHunk(hunk));
      continue;
    }

    const expanded = expandHunkWithAST(hunk, tree.rootNode);
    results.push(expanded);
  }

  return results;
}

/**
 * Build a passthrough ExpandedHunk where expandedRange equals originalRange.
 */
function makePassthroughHunk(hunk: DiffHunk): ExpandedHunk {
  return {
    path: hunk.path,
    originalRange: { start: hunk.startLine, end: hunk.endLine },
    expandedRange: { start: hunk.startLine, end: hunk.endLine },
  };
}

/**
 * Walk the AST to find the smallest enclosing scope node for the hunk's line range,
 * then expand the range to that node's boundaries (capped at 3× original size).
 */
function expandHunkWithAST(hunk: DiffHunk, rootNode: TSNode): ExpandedHunk {
  const original = { start: hunk.startLine, end: hunk.endLine };

  // Tree-sitter uses 0-based rows; our DiffHunk uses 1-based lines.
  const hunkStartRow = hunk.startLine - 1;
  const hunkEndRow = hunk.endLine - 1;

  const enclosing = findSmallestEnclosingScope(rootNode, hunkStartRow, hunkEndRow);

  if (enclosing === null) {
    return {
      path: hunk.path,
      originalRange: original,
      expandedRange: { start: original.start, end: original.end },
    };
  }

  // Convert 0-based rows back to 1-based lines.
  const scopeStart = enclosing.node.startPosition.row + 1;
  const scopeEnd = enclosing.node.endPosition.row + 1;

  const originalSize = original.end - original.start + 1;
  const maxExpandedSize = originalSize * MAX_EXPANSION_RATIO;
  const scopeSize = scopeEnd - scopeStart + 1;

  let expandedStart: number;
  let expandedEnd: number;

  if (scopeSize <= maxExpandedSize) {
    // Enclosing scope fits within the cap — use its full range.
    expandedStart = scopeStart;
    expandedEnd = scopeEnd;
  } else {
    // Scope is too large — cap the expansion, centered on the original range.
    const budget = maxExpandedSize;
    const beforeBudget = Math.floor((budget - originalSize) / 2);
    const afterBudget = budget - originalSize - beforeBudget;

    expandedStart = Math.max(scopeStart, original.start - beforeBudget);
    expandedEnd = Math.min(scopeEnd, original.end + afterBudget);

    // Re-distribute unused budget if one side hit the scope boundary.
    const actualBefore = original.start - expandedStart;
    const actualAfter = expandedEnd - original.end;
    const unusedBefore = beforeBudget - actualBefore;
    const unusedAfter = afterBudget - actualAfter;

    if (unusedBefore > 0) {
      expandedEnd = Math.min(scopeEnd, expandedEnd + unusedBefore);
    }
    if (unusedAfter > 0) {
      expandedStart = Math.max(scopeStart, expandedStart - unusedAfter);
    }
  }

  const symbolName = extractSymbolName(enclosing.node);

  const result: ExpandedHunk = {
    path: hunk.path,
    originalRange: original,
    expandedRange: { start: expandedStart, end: expandedEnd },
  };

  if (symbolName !== null) {
    return { ...result, enclosingSymbol: symbolName };
  }

  return result;
}

/**
 * Result of finding an enclosing scope node.
 */
interface EnclosingScope {
  readonly node: TSNode;
}

export interface EnclosingScopeInfo {
  readonly node: TSNode;
  readonly name: string | null;
  readonly range: { start: number; end: number };
}

export function findEnclosingScopeForLines(
  rootNode: TSNode,
  startLine: number,
  endLine: number,
): EnclosingScopeInfo | null {
  const enclosing = findSmallestEnclosingScope(rootNode, startLine - 1, endLine - 1);
  if (enclosing === null) {
    return null;
  }

  return {
    node: enclosing.node,
    name: extractSymbolName(enclosing.node),
    range: {
      start: enclosing.node.startPosition.row + 1,
      end: enclosing.node.endPosition.row + 1,
    },
  };
}

/**
 * Walk the AST depth-first, finding the smallest ENCLOSING_NODE_TYPES node
 * that fully contains the given row range.
 */
function findSmallestEnclosingScope(
  node: TSNode,
  startRow: number,
  endRow: number,
): EnclosingScope | null {
  // Check if this node even contains the target range.
  if (node.startPosition.row > startRow || node.endPosition.row < endRow) {
    return null;
  }

  // Recurse into children first to find the smallest match.
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child === null) continue;

    // Skip children that clearly don't contain the range.
    if (child.endPosition.row < startRow || child.startPosition.row > endRow) {
      continue;
    }

    const childResult = findSmallestEnclosingScope(child, startRow, endRow);
    if (childResult !== null) {
      return childResult;
    }
  }

  // No child matched — check if the current node is an enclosing scope type.
  if (ENCLOSING_NODE_TYPES.has(node.type)) {
    return { node };
  }

  return null;
}

/**
 * Extract a human-readable symbol name from an AST scope node.
 *
 * Looks for the first `identifier` or `property_identifier` child to build
 * a label like "function login" or "class AuthService".
 */
export function extractSymbolName(node: TSNode): string | null {
  const kind = humanReadableKind(node.type);

  for (let i = 0; i < node.namedChildCount; i++) {
    const child = node.namedChild(i);
    if (child === null) continue;

    if (child.type === 'identifier' || child.type === 'property_identifier') {
      // Reconstruct the name from the node's text range.
      // Since we only have positional info (no direct `.text`), we rely on
      // the node type + position. However, web-tree-sitter SyntaxNode does
      // expose `.text` — use it when available.
      const text = extractNodeText(child);
      if (text !== null) {
        return kind !== null ? `${kind} ${text}` : text;
      }
    }

    // For export_statement, the identifier may be nested deeper (e.g., in
    // the exported declaration). Check one level down.
    if (node.type === 'export_statement') {
      const nested = extractSymbolName(child);
      if (nested !== null) return nested;
    }
  }

  return kind;
}

/**
 * Try to extract text from a tree-sitter node. web-tree-sitter exposes a
 * `.text` property on SyntaxNode, but our minimal interface doesn't declare it.
 * Use a safe runtime check.
 */
function extractNodeText(node: TSNode): string | null {
  const n = node as TSNode & { text?: string };
  if (typeof n.text === 'string' && n.text.length > 0) {
    return n.text;
  }
  return null;
}

/**
 * Map tree-sitter node type to a human-readable scope kind prefix.
 */
function humanReadableKind(nodeType: string): string | null {
  switch (nodeType) {
    case 'function_declaration':
    case 'function_definition':
    case 'function_item':
      return 'function';
    case 'arrow_function':
      return 'function';
    case 'method_definition':
    case 'method_declaration':
      return 'method';
    case 'class_declaration':
    case 'class_definition':
      return 'class';
    case 'interface_declaration':
      return 'interface';
    case 'type_alias_declaration':
      return 'type';
    case 'impl_item':
      return 'impl';
    case 'export_statement':
      return null; // defer to the nested declaration's kind
    default:
      return null;
  }
}
