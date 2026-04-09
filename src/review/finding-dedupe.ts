import type { ReviewFinding, FindingCluster } from './contracts.js';
import { severityRank } from './contracts.js';

// ---------------------------------------------------------------------------
// Normalization helpers
// ---------------------------------------------------------------------------

/** Normalize a file path for grouping (lowercase, trim). */
function normalizePath(path: string): string {
  return path.trim().toLowerCase();
}

/** Common English stop words and articles to strip for intent comparison. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'will',
  'would',
  'could',
  'should',
  'may',
  'might',
  'shall',
  'can',
  'must',
  'of',
  'in',
  'to',
  'for',
  'with',
  'on',
  'at',
  'by',
  'from',
  'as',
  'into',
  'this',
  'that',
  'it',
  'its',
  'here',
  'there',
  'and',
  'or',
  'but',
  'not',
  'no',
  'if',
  'then',
  'so',
  'than',
  'too',
  'very',
  'just',
  'also',
]);

/** Common code-review verbs to stem for intent matching. */
const STEM_MAP: ReadonlyMap<string, string> = new Map([
  ['missing', 'miss'],
  ['checked', 'check'],
  ['checking', 'check'],
  ['checks', 'check'],
  ['validated', 'valid'],
  ['validating', 'valid'],
  ['validation', 'valid'],
  ['handled', 'handle'],
  ['handling', 'handle'],
  ['handles', 'handle'],
  ['returned', 'return'],
  ['returning', 'return'],
  ['returns', 'return'],
  ['called', 'call'],
  ['calling', 'call'],
  ['calls', 'call'],
  ['used', 'use'],
  ['using', 'use'],
  ['uses', 'use'],
  ['added', 'add'],
  ['adding', 'add'],
  ['adds', 'add'],
  ['removed', 'remove'],
  ['removing', 'remove'],
  ['removes', 'remove'],
  ['nullable', 'null'],
  ['nulls', 'null'],
  ['undefined', 'undef'],
  ['errors', 'error'],
  ['errored', 'error'],
  ['erroring', 'error'],
  ['throws', 'throw'],
  ['throwing', 'throw'],
  ['thrown', 'throw'],
]);

/**
 * Normalize text for intent comparison:
 * - Lowercase
 * - Remove backtick-quoted code spans
 * - Strip stop words
 * - Apply simple stemming
 * - Return deduplicated token set
 */
function normalizeIntentTokens(text: string): Set<string> {
  const lower = text.toLowerCase();
  // Remove backtick-quoted spans
  const withoutCode = lower.replace(/`[^`]+`/g, '');
  // Tokenize on non-word characters
  const tokens = withoutCode.split(/\W+/).filter((t) => t.length > 0);
  // Remove stop words and apply stemming
  const normalized = tokens.filter((t) => !STOP_WORDS.has(t)).map((t) => STEM_MAP.get(t) ?? t);
  return new Set(normalized);
}

/**
 * Compute Jaccard similarity between two token sets.
 * Returns a value between 0 (no overlap) and 1 (identical sets).
 */
function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Threshold for considering two findings as duplicates based on intent similarity. */
const INTENT_SIMILARITY_THRESHOLD = 0.4;

// ---------------------------------------------------------------------------
// Line proximity
// ---------------------------------------------------------------------------

/** Default line window for considering findings as "nearby". */
const LINE_WINDOW = 10;

function isNearbyLine(lineA: number, lineB: number, window: number = LINE_WINDOW): boolean {
  return Math.abs(lineA - lineB) < window;
}

// ---------------------------------------------------------------------------
// Cluster key construction
// ---------------------------------------------------------------------------

/**
 * Build a cluster key from a finding.
 * Uses: normalized path + OWASP/CWE if present.
 * Findings with different security tags (CWE/OWASP) are NOT collapsed.
 */
function buildSecurityTag(finding: ReviewFinding): string {
  const parts: string[] = [];
  if (finding.owaspCategory) parts.push(`owasp:${finding.owaspCategory.toLowerCase()}`);
  if (finding.cweId) parts.push(`cwe:${finding.cweId.toLowerCase()}`);
  return parts.join('|');
}

// ---------------------------------------------------------------------------
// Representative selection
// ---------------------------------------------------------------------------

/**
 * Pick the best representative from a group of findings.
 * Priority: highest severity > highest confidence > lowest line number.
 */
function pickRepresentative(findings: readonly ReviewFinding[]): ReviewFinding {
  if (findings.length === 1) return findings[0]!;

  const confidenceRank: Record<string, number> = {
    high: 0,
    medium: 1,
    low: 2,
  };

  return [...findings].sort((a, b) => {
    // Highest severity first (lower rank = higher severity)
    const sevDiff = severityRank[a.severity] - severityRank[b.severity];
    if (sevDiff !== 0) return sevDiff;

    // Highest confidence first
    const confA = a.confidence ? (confidenceRank[a.confidence] ?? 3) : 3;
    const confB = b.confidence ? (confidenceRank[b.confidence] ?? 3) : 3;
    if (confA !== confB) return confA - confB;

    // Lowest line number first
    return a.line - b.line;
  })[0]!;
}

// ---------------------------------------------------------------------------
// Deduplication result
// ---------------------------------------------------------------------------

export interface DeduplicationResult {
  readonly kept: readonly ReviewFinding[];
  readonly clusters: readonly FindingCluster[];
  readonly deduped: number;
}

// ---------------------------------------------------------------------------
// Main deduplication function
// ---------------------------------------------------------------------------

/**
 * Deduplicate findings by semantic root cause.
 *
 * Clustering layers:
 * 1. Group by normalized file path
 * 2. Within same file, cluster by nearby line window (±10 lines)
 * 3. Within nearby lines, cluster by normalized intent (title + body)
 * 4. If OWASP/CWE tags present, use those as additional cluster key
 *    (findings with different security tags are NOT collapsed)
 *
 * Returns the representative finding per cluster plus full cluster info.
 */
export function deduplicateFindings(findings: readonly ReviewFinding[]): DeduplicationResult {
  if (findings.length <= 1) {
    return {
      kept: findings.slice(),
      clusters: findings.map((f) => ({
        representative: f,
        duplicates: [],
        clusterKey: `${normalizePath(f.path)}:${f.line}`,
        size: 1,
      })),
      deduped: 0,
    };
  }

  // Step 1: Group by normalized path
  const byPath = new Map<string, ReviewFinding[]>();
  for (const finding of findings) {
    const key = normalizePath(finding.path);
    const group = byPath.get(key);
    if (group) {
      group.push(finding);
    } else {
      byPath.set(key, [finding]);
    }
  }

  const allClusters: FindingCluster[] = [];

  // Step 2: Within each path group, cluster by line proximity + intent
  for (const [pathKey, pathFindings] of byPath) {
    // Sort by line for proximity detection
    const sorted = [...pathFindings].sort((a, b) => a.line - b.line);

    // Build proximity groups
    const proximityGroups: ReviewFinding[][] = [];
    let currentGroup: ReviewFinding[] = [sorted[0]!];

    for (let i = 1; i < sorted.length; i++) {
      const prev = currentGroup[currentGroup.length - 1]!;
      const curr = sorted[i]!;

      if (isNearbyLine(prev.line, curr.line)) {
        currentGroup.push(curr);
      } else {
        proximityGroups.push(currentGroup);
        currentGroup = [curr];
      }
    }
    proximityGroups.push(currentGroup);

    // Step 3: Within each proximity group, cluster by intent similarity + security tag
    for (const group of proximityGroups) {
      // Use greedy clustering: for each finding, try to merge into an existing cluster
      const clusters: { tokens: Set<string>; secTag: string; members: ReviewFinding[] }[] = [];

      for (const finding of group) {
        const tokens = normalizeIntentTokens(`${finding.title} ${finding.body}`);
        const secTag = buildSecurityTag(finding);

        // Try to find an existing cluster with matching security tag and similar intent
        let merged = false;
        for (const cluster of clusters) {
          // Different security tags → cannot merge
          if (cluster.secTag !== secTag) continue;

          if (jaccardSimilarity(tokens, cluster.tokens) >= INTENT_SIMILARITY_THRESHOLD) {
            cluster.members.push(finding);
            // Merge tokens into cluster for better matching of subsequent findings
            for (const t of tokens) cluster.tokens.add(t);
            merged = true;
            break;
          }
        }

        if (!merged) {
          clusters.push({ tokens, secTag, members: [finding] });
        }
      }

      // Build FindingCluster for each intent cluster
      for (const cluster of clusters) {
        const representative = pickRepresentative(cluster.members);
        const duplicates = cluster.members.filter((m) => m !== representative);
        const tokenSummary = [...cluster.tokens].slice(0, 5).join('-');
        const clusterKey = `${pathKey}:${representative.line}:${tokenSummary}`;

        allClusters.push({
          representative,
          duplicates,
          clusterKey,
          size: cluster.members.length,
        });
      }
    }
  }

  const kept = allClusters.map((c) => c.representative);
  const deduped = findings.length - kept.length;

  return { kept, clusters: allClusters, deduped };
}
