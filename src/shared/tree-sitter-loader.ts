import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Language, Parser } from 'web-tree-sitter';

// ---------------------------------------------------------------------------
// Extension → tree-sitter language name mapping
// ---------------------------------------------------------------------------

const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.java': 'java',
  '.rs': 'rust',
  '.c': 'c',
  '.cpp': 'cpp',
  '.h': 'c',
  '.hpp': 'cpp',
};

// ---------------------------------------------------------------------------
// Lazy WASM runtime initialisation
// ---------------------------------------------------------------------------

let initialized = false;

async function ensureInitialized(): Promise<void> {
  if (initialized) return;

  // The web-tree-sitter runtime ships its own .wasm binary alongside the JS
  // entry-point.  We tell Emscripten where to find it via `locateFile`.
  const require = createRequire(import.meta.url);
  const wasmModulePath = require.resolve('web-tree-sitter/web-tree-sitter.wasm');

  await Parser.init({
    locateFile: () => wasmModulePath,
  });
  initialized = true;
}

// ---------------------------------------------------------------------------
// Per-language grammar cache
// ---------------------------------------------------------------------------

const languageCache = new Map<string, Language>();

/**
 * Resolve the filesystem path to a tree-sitter grammar WASM file.
 *
 * Grammars are expected at the conventional npm package location:
 *   `node_modules/tree-sitter-{lang}/tree-sitter-{lang}.wasm`
 *
 * When the npm package is not installed we fall back to a local `grammars/`
 * directory relative to the project root.
 */
function resolveGrammarPath(languageName: string): string {
  const require = createRequire(import.meta.url);

  try {
    const pkgName = `tree-sitter-${languageName}`;
    return require.resolve(`${pkgName}/${pkgName}.wasm`);
  } catch {
    // Fallback: look in a local grammars/ directory at the project root.
    const __dirname = dirname(fileURLToPath(import.meta.url));
    return join(__dirname, '..', '..', 'grammars', `tree-sitter-${languageName}.wasm`);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Get a tree-sitter parser configured for the language inferred from `filePath`.
 *
 * Returns `null` when the extension is unsupported or the grammar WASM cannot
 * be loaded — callers should fall back to non-AST heuristics in that case.
 */
export async function getParserForFile(filePath: string): Promise<Parser | null> {
  const ext = filePath.slice(filePath.lastIndexOf('.'));
  const languageName = EXTENSION_TO_LANGUAGE[ext];
  if (!languageName) return null;

  try {
    await ensureInitialized();

    let language = languageCache.get(languageName);
    if (!language) {
      const wasmPath = resolveGrammarPath(languageName);
      language = await Language.load(wasmPath);
      languageCache.set(languageName, language);
    }

    const parser = new Parser();
    parser.setLanguage(language);
    return parser;
  } catch {
    // Graceful fallback — grammar not available
    return null;
  }
}

/**
 * Check whether tree-sitter can (in principle) handle the given file path.
 * This only checks the extension — the grammar WASM may still be missing.
 */
export function isTreeSitterSupported(filePath: string): boolean {
  const ext = filePath.slice(filePath.lastIndexOf('.'));
  return ext in EXTENSION_TO_LANGUAGE;
}

/**
 * Get the tree-sitter language name for a file path, or `null` if unsupported.
 */
export function getLanguageName(filePath: string): string | null {
  const ext = filePath.slice(filePath.lastIndexOf('.'));
  return EXTENSION_TO_LANGUAGE[ext] ?? null;
}
