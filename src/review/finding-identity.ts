import { createHash } from 'node:crypto';
import type { FindingIdentity, ReviewFinding } from './contracts.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Number of lines above and below the finding line to include in context. */
const CONTEXT_WINDOW_LINES = 5;

/** Articles to strip from titles during normalization. */
const TITLE_ARTICLES = /^(the|a|an)\s+/i;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compute a structured identity for a review finding.
 *
 * The identity is designed to be stable across:
 * - Minor line shifts (uses context window hashing)
 * - Title rewording (normalizes to lowercase, strips articles/whitespace)
 * - Path case differences (lowercased)
 *
 * When file content is not available, the function degrades gracefully
 * by hashing the finding title + body instead of actual code snippets.
 */
export function computeFindingIdentity(
  finding: ReviewFinding,
  context?: { fileContent?: string },
): FindingIdentity {
  const ruleKey = computeRuleKey(finding);
  const primaryLocation = computePrimaryLocation(finding);
  const snippetHash = computeSnippetHash(finding, context?.fileContent);
  const contextHash = computeContextHash(finding, context?.fileContent);
  const legacyFingerprint = computeLegacyFingerprint(finding);
  const composite = computeComposite(
    ruleKey,
    primaryLocation,
    snippetHash,
    contextHash,
    legacyFingerprint,
  );

  return {
    ruleKey,
    primaryLocation,
    snippetHash,
    contextHash,
    legacyFingerprint,
    composite,
  };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Derive a stable rule key from the finding's title (and category if present).
 * Normalizes to lowercase, strips articles and excess whitespace.
 */
function computeRuleKey(finding: ReviewFinding): string {
  let normalized = finding.title.toLowerCase().trim();

  // Strip leading articles
  normalized = normalized.replace(TITLE_ARTICLES, '');

  // Collapse whitespace
  normalized = normalized.replace(/\s+/g, ' ').trim();

  return normalized;
}

/**
 * Compute the primary location with a normalized path and a line range.
 */
function computePrimaryLocation(finding: ReviewFinding): FindingIdentity['primaryLocation'] {
  const path = finding.path.toLowerCase();
  const lineRange: readonly [number, number] = [
    Math.max(1, finding.line - CONTEXT_WINDOW_LINES),
    finding.line + CONTEXT_WINDOW_LINES,
  ];

  return { path, lineRange };
}

/**
 * Hash the code snippet near the finding.
 * If file content is available, extract lines around the finding's line.
 * Otherwise, hash the finding title + body as a fallback.
 */
function computeSnippetHash(finding: ReviewFinding, fileContent?: string): string {
  let content: string;

  if (fileContent) {
    const lines = fileContent.split('\n');
    const start = Math.max(0, finding.line - 1 - 2);
    const end = Math.min(lines.length, finding.line - 1 + 3);
    content = lines
      .slice(start, end)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .join('\n');
  } else {
    // Fallback: hash title + body
    content = `${finding.title}\n${finding.body}`.replace(/\s+/g, ' ').trim();
  }

  return sha256Hex(content);
}

/**
 * Hash the surrounding context of the finding.
 * Uses file path + lines in a wider window around the finding.
 * When file content is unavailable, uses path + finding metadata.
 */
function computeContextHash(finding: ReviewFinding, fileContent?: string): string {
  const normalizedPath = finding.path.toLowerCase();

  if (fileContent) {
    const lines = fileContent.split('\n');
    const start = Math.max(0, finding.line - 1 - CONTEXT_WINDOW_LINES);
    const end = Math.min(lines.length, finding.line - 1 + CONTEXT_WINDOW_LINES + 1);
    const contextLines = lines
      .slice(start, end)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .join('\n');
    return sha256Hex(`${normalizedPath}\n${contextLines}`);
  }

  // Fallback without file content
  return sha256Hex(`${normalizedPath}\n${finding.severity}\n${finding.title}`);
}

/**
 * Generate a legacy fingerprint compatible with the existing fingerprintFinding().
 * Uses: sha256(path.toLowerCase() + '::' + severity + '::' + title.toLowerCase().normalized)[0:16]
 */
function computeLegacyFingerprint(finding: ReviewFinding): string {
  const normalized = [
    finding.path.toLowerCase(),
    finding.severity,
    finding.title.toLowerCase().replace(/\s+/g, ' ').trim(),
  ].join('::');
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

/**
 * Build a deterministic composite key from all identity parts.
 */
function computeComposite(
  ruleKey: string,
  primaryLocation: FindingIdentity['primaryLocation'],
  snippetHash: string,
  contextHash: string,
  legacyFingerprint: string,
): string {
  const parts = [
    ruleKey,
    primaryLocation.path,
    primaryLocation.lineRange
      ? `${primaryLocation.lineRange[0]}-${primaryLocation.lineRange[1]}`
      : '',
    snippetHash,
    contextHash,
    legacyFingerprint,
  ].join('|');
  return sha256Hex(parts);
}

/**
 * Compute a full SHA-256 hex digest.
 */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
