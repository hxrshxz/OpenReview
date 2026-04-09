import type { ReachabilityResult } from '../review/contracts.js';

// ---------------------------------------------------------------------------
// Import detection patterns
// ---------------------------------------------------------------------------

/**
 * Common import/require patterns across JS/TS ecosystems.
 * Matches: import ... from 'pkg', require('pkg'), import('pkg')
 */
const JS_IMPORT_PATTERNS: readonly RegExp[] = [
  /(?:^|\s)import\s+.*?from\s+['"]([^'"./][^'"]*)['"]/gm,
  /(?:^|\s)import\s*\(\s*['"]([^'"./][^'"]*)['"]\s*\)/gm,
  /require\s*\(\s*['"]([^'"./][^'"]*)['"]\s*\)/gm,
];

/**
 * Python import patterns.
 * Matches: import pkg, from pkg import ..., from pkg.sub import ...
 */
const PYTHON_IMPORT_PATTERNS: readonly RegExp[] = [
  /^import\s+([a-zA-Z0-9_]+)/gm,
  /^from\s+([a-zA-Z0-9_]+)(?:\.[a-zA-Z0-9_]+)*\s+import/gm,
];

/**
 * Go import patterns.
 * Matches: import "github.com/org/repo"
 */
const GO_IMPORT_PATTERNS: readonly RegExp[] = [/"([^"]+)"/gm];

/**
 * Extract package names from file content using language-appropriate patterns.
 */
function extractImportedPackages(filePath: string, content: string): Set<string> {
  const packages = new Set<string>();

  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  let patterns: readonly RegExp[];

  switch (ext) {
    case 'ts':
    case 'tsx':
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      patterns = JS_IMPORT_PATTERNS;
      break;
    case 'py':
      patterns = PYTHON_IMPORT_PATTERNS;
      break;
    case 'go':
      patterns = GO_IMPORT_PATTERNS;
      break;
    default:
      // For unknown file types, try JS patterns as a broad heuristic
      patterns = JS_IMPORT_PATTERNS;
      break;
  }

  for (const pattern of patterns) {
    // Reset lastIndex for each pattern since they use the global flag
    const re = new RegExp(pattern.source, pattern.flags);
    for (;;) {
      const match = re.exec(content);
      if (match === null) break;
      const pkg = match[1];
      if (pkg) {
        // For scoped packages (@scope/name), keep as-is
        // For regular packages, take only the top-level name
        const normalized = pkg.startsWith('@') ? pkg : pkg.split('/')[0]!;
        packages.add(normalized);
      }
    }
  }

  return packages;
}

// ---------------------------------------------------------------------------
// Reachability analysis
// ---------------------------------------------------------------------------

/**
 * Analyze whether a package is reachable from the changed files.
 *
 * Deterministic, local-only analysis:
 * - Checks if any changed file imports the package
 * - Checks if package appears in import statements of provided file contents
 * - Defaults to 'unknown' if file contents are unavailable
 *
 * All analysis is deterministic and makes no network calls.
 */
export function analyzeReachability(
  pkg: string,
  context: {
    readonly changedFiles: readonly string[];
    readonly fileContents?: ReadonlyMap<string, string>;
  },
): ReachabilityResult {
  const { changedFiles, fileContents } = context;

  // If no file contents are available, we cannot determine reachability
  if (!fileContents || fileContents.size === 0) {
    return {
      package: pkg,
      reachable: 'unknown',
      importedBy: [],
      changedImports: false,
    };
  }

  const importedBy: string[] = [];
  let changedImports = false;

  // Check each file for imports of this package
  for (const [filePath, content] of fileContents) {
    const importedPackages = extractImportedPackages(filePath, content);

    if (importedPackages.has(pkg)) {
      importedBy.push(filePath);

      // Check if this importing file is in the changed files set
      if (changedFiles.includes(filePath)) {
        changedImports = true;
      }
    }
  }

  const reachable: boolean | 'unknown' =
    importedBy.length > 0 ? true : fileContents.size > 0 ? false : 'unknown';

  return {
    package: pkg,
    reachable,
    importedBy,
    changedImports,
  };
}

/**
 * Batch-analyze reachability for multiple packages.
 */
export function analyzeReachabilityBatch(
  packages: readonly string[],
  context: {
    readonly changedFiles: readonly string[];
    readonly fileContents?: ReadonlyMap<string, string>;
  },
): ReadonlyMap<string, ReachabilityResult> {
  const results = new Map<string, ReachabilityResult>();

  for (const pkg of packages) {
    results.set(pkg, analyzeReachability(pkg, context));
  }

  return results;
}
