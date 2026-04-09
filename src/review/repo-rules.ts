import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { ReviewStateStore } from '../storage/store.js';

const RULES_FILE_PATH = '.openreview/rules.md';
const MAX_RULES_CHARS = 2000;

/**
 * Load repo-scoped review rules from .openreview/rules.md.
 * Returns the raw markdown content, or null if no rules file exists.
 * Truncated to 2000 chars to prevent prompt bloat.
 */
export async function loadRepoRules(repoRoot: string): Promise<string | null> {
  try {
    const content = await readFile(join(repoRoot, RULES_FILE_PATH), 'utf-8');
    if (!content.trim()) return null;
    return content.length > MAX_RULES_CHARS
      ? content.slice(0, MAX_RULES_CHARS) + '\n... (rules truncated)'
      : content;
  } catch {
    // File doesn't exist or can't be read — that's fine
    return null;
  }
}

/**
 * Render repo rules as a prompt section.
 * Returns null if no rules are available.
 */
export function renderRepoRulesSection(rulesContent: string): string {
  return [
    '## Team-Defined Review Rules',
    'The following rules are defined by the repository maintainers in `.openreview/rules.md`.',
    'You MUST follow these rules:',
    '',
    rulesContent,
  ].join('\n');
}

/**
 * Collect approved governed memory content to include alongside static repo rules.
 * Returns an array of content strings from approved memories, or empty array if none.
 */
export function getApprovedMemoryRules(store: ReviewStateStore, repoId: string): string[] {
  try {
    const approved = store.getApprovedMemories(repoId);
    return approved.map((m) => m.content);
  } catch {
    return [];
  }
}
