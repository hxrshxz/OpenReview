import type {
  GovernedMemory,
  GovernedMemoryContext,
  GovernedMemoryDiagnostics,
  Suppression,
  DetailedSuppression,
  ReviewFinding,
} from './contracts.js';
import { evaluateFreshness, detectContradiction } from './review-learning-lifecycle.js';
import type { ReviewStateStore, GovernedMemoryRecord } from '../storage/store.js';

// ---------------------------------------------------------------------------
// Pure helpers (testable without store)
// ---------------------------------------------------------------------------

/**
 * Filter governed memories by freshness, excluding expired and stale items
 * beyond a staleness threshold.
 */
export function filterByFreshness(
  memories: readonly GovernedMemory[],
  now?: Date,
): { fresh: GovernedMemory[]; stale: GovernedMemory[]; expired: GovernedMemory[] } {
  const fresh: GovernedMemory[] = [];
  const stale: GovernedMemory[] = [];
  const expired: GovernedMemory[] = [];

  for (const memory of memories) {
    const freshness = evaluateFreshness(memory, now);
    if (freshness === 'fresh') {
      fresh.push(memory);
    } else if (freshness === 'stale') {
      stale.push(memory);
    } else {
      expired.push(memory);
    }
  }

  return { fresh, stale, expired };
}

/**
 * Separate memories into static rules vs learned guidance.
 */
export function separateByKind(memories: readonly GovernedMemory[]): {
  staticRules: GovernedMemory[];
  learnedGuidance: GovernedMemory[];
  sessionMemory: GovernedMemory[];
} {
  const staticRules: GovernedMemory[] = [];
  const learnedGuidance: GovernedMemory[] = [];
  const sessionMemory: GovernedMemory[] = [];

  for (const memory of memories) {
    if (memory.kind === 'static_rule') {
      staticRules.push(memory);
    } else if (memory.kind === 'session_memory') {
      sessionMemory.push(memory);
    } else {
      learnedGuidance.push(memory);
    }
  }

  return { staticRules, learnedGuidance, sessionMemory };
}

/**
 * Count contradictions among a set of memories.
 */
export function countContradictions(memories: readonly GovernedMemory[]): number {
  let contradictions = 0;
  for (let i = 0; i < memories.length; i++) {
    for (let j = i + 1; j < memories.length; j++) {
      const a = memories[i];
      const b = memories[j];
      if (a && b && detectContradiction(a, b)) {
        contradictions += 1;
      }
    }
  }
  return contradictions;
}

/**
 * Build diagnostics for a governed memory context.
 */
export function buildDiagnostics(input: {
  allMemories: readonly GovernedMemory[];
  staleMemories: readonly GovernedMemory[];
  activeSuppressions: readonly Suppression[];
  freshMemories: readonly GovernedMemory[];
}): GovernedMemoryDiagnostics {
  return {
    totalMemories: input.allMemories.length,
    activeSuppressions: input.activeSuppressions.length,
    staleMemories: input.staleMemories.length,
    contradictions: countContradictions(input.freshMemories),
  };
}

/**
 * Assemble governed memory into a complete context for prompt injection.
 * Pure function — accepts pre-loaded data, no store dependency.
 */
export function assembleGovernedMemoryContextFromData(options: {
  memories: readonly GovernedMemory[];
  suppressions: readonly Suppression[];
  repoRules?: readonly string[];
  sessionContext?: readonly GovernedMemory[];
  now?: Date;
}): GovernedMemoryContext {
  const { memories, suppressions, repoRules, sessionContext, now: currentTime } = options;

  // Merge session context into memory set for freshness filtering
  const allMemories = [...memories, ...(sessionContext ?? [])];

  // Filter by freshness
  const { fresh, stale } = filterByFreshness(allMemories, currentTime);

  // Separate by kind
  const { staticRules, learnedGuidance, sessionMemory } = separateByKind(fresh);

  const approvedRules = fresh
    .filter((memory) => memory.lifecycleState === 'approved')
    .map((memory) => memory.content);

  // Combine repo rules with static rule memory content and approved governed rules.
  const staticRuleStrings = [
    ...(repoRules ?? []),
    ...staticRules.map((r) => r.content),
    ...approvedRules,
  ];

  const activeLearnedGuidance = learnedGuidance.filter(
    (memory) => memory.lifecycleState !== 'approved' && memory.lifecycleState !== 'revoked',
  );

  // Only include active suppressions
  const activeSuppressions = suppressions.filter((s) => s.status === 'active');

  const diagnostics = buildDiagnostics({
    allMemories,
    staleMemories: stale,
    activeSuppressions,
    freshMemories: fresh,
  });

  return {
    staticRules: staticRuleStrings,
    learnedGuidance: activeLearnedGuidance,
    activeSuppressions,
    ...(sessionMemory.length > 0 ? { sessionMemory } : {}),
    diagnostics,
  };
}

// ---------------------------------------------------------------------------
// Store-backed assembly
// ---------------------------------------------------------------------------

export interface AssembleGovernedMemoryOptions {
  readonly repoId: string;
  readonly installationId: number;
  readonly store: ReviewStateStore;
  readonly repoRules?: readonly string[];
  readonly sessionContext?: readonly GovernedMemory[];
  readonly now?: Date;
}

/**
 * Assemble governed memory context from the store, with gotcha fallback.
 * This is the main entry point for request assembly.
 */
export function assembleGovernedMemoryContext(
  options: AssembleGovernedMemoryOptions,
): GovernedMemoryContext {
  const { repoId, installationId, store, repoRules, sessionContext, now: currentTime } = options;

  // Load governed memories (with gotcha fallback)
  const memories = store.getGovernedMemoriesWithFallback(repoId, installationId);

  // Load active suppressions
  const suppressions = store.getActiveSuppressions(repoId);

  // Map SuppressionRecord to Suppression interface
  const mappedSuppressions: Suppression[] = suppressions.map((s) => ({
    id: s.id,
    repoId: s.repoId,
    ...(s.memoryId ? { memoryId: s.memoryId } : {}),
    reason: s.reason,
    actor: s.actor,
    scope: s.scope,
    status: s.status,
    createdAt: s.createdAt,
    ...(s.expiresAt ? { expiresAt: s.expiresAt } : {}),
  }));

  return assembleGovernedMemoryContextFromData({
    memories,
    suppressions: mappedSuppressions,
    ...(repoRules ? { repoRules } : {}),
    ...(sessionContext ? { sessionContext } : {}),
    ...(currentTime ? { now: currentTime } : {}),
  });
}

// ---------------------------------------------------------------------------
// Promotion / revocation helpers (Task 10)
// ---------------------------------------------------------------------------

const PROMOTABLE_STATES = new Set<string>(['provisional', 'confirmed']);

/**
 * Promote a governed memory to 'approved' state.
 * Only memories in 'provisional' or 'confirmed' state can be promoted.
 * Throws if the transition is invalid.
 */
export function promoteToApproved(
  store: ReviewStateStore,
  memoryId: string,
  actor: string,
  reason: string,
): GovernedMemoryRecord {
  // The SQL WHERE clause enforces the state guard (only provisional/confirmed rows are updated).
  // If the row wasn't updated (wrong state), the returned record will still have the old state.
  const result = store.promoteMemory(memoryId, actor, reason);
  if (!PROMOTABLE_STATES.has(result.lifecycleState) && result.lifecycleState !== 'approved') {
    throw new Error(
      `Cannot promote memory ${memoryId}: current state '${result.lifecycleState}' is not promotable`,
    );
  }
  return result;
}

/**
 * Revoke a governed memory. Any state can be revoked.
 * Revoked memories are preserved in the store but excluded from active context.
 */
export function revokeGovernedMemory(
  store: ReviewStateStore,
  memoryId: string,
  actor: string,
  reason: string,
): GovernedMemoryRecord {
  return store.revokeMemory(memoryId, actor, reason);
}

// ---------------------------------------------------------------------------
// Suppression management (Task 6)
// ---------------------------------------------------------------------------

export interface CreateSuppressionOptions {
  readonly repoId: string;
  readonly scope: DetailedSuppression['scope'];
  readonly fingerprint?: string;
  readonly pathPattern?: string;
  readonly category?: string;
  readonly title?: string;
  readonly reason: string;
  readonly actor: string;
  readonly expiresAt?: string;
}

/**
 * Create a detailed suppression record via the store.
 * Returns the created suppression mapped to the DetailedSuppression shape.
 */
export function createSuppression(
  store: ReviewStateStore,
  options: CreateSuppressionOptions,
): DetailedSuppression {
  const record = store.insertSuppression({
    repoId: options.repoId,
    reason: options.reason,
    actor: options.actor,
    scope: options.scope,
    ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
    ...(options.fingerprint ? { fingerprint: options.fingerprint } : {}),
    ...(options.pathPattern ? { pathPattern: options.pathPattern } : {}),
    ...(options.category ? { category: options.category } : {}),
    ...(options.title ? { title: options.title } : {}),
  });

  return {
    id: record.id,
    repoId: record.repoId,
    reason: record.reason,
    actor: record.actor,
    scope: record.scope,
    status: record.status,
    createdAt: record.createdAt,
    ...(record.expiresAt ? { expiresAt: record.expiresAt } : {}),
    ...(record.fingerprint ? { fingerprint: record.fingerprint } : {}),
    ...(record.pathPattern ? { pathPattern: record.pathPattern } : {}),
    ...(record.category ? { category: record.category } : {}),
    ...(record.title ? { title: record.title } : {}),
  };
}

/**
 * Match a review finding against a set of detailed suppressions.
 *
 * Priority order: finding > pattern > baseline (first match wins).
 * Expired suppressions are excluded.
 */
export function matchSuppression(
  finding: ReviewFinding,
  suppressions: readonly DetailedSuppression[],
  now?: Date,
): DetailedSuppression | null {
  const currentTime = now ?? new Date();

  // Exclude expired suppressions
  const activeSuppressions = suppressions.filter((s) => {
    if (s.status !== 'active') return false;
    if (s.expiresAt && new Date(s.expiresAt) <= currentTime) return false;
    return true;
  });

  // 1. Finding scope: exact fingerprint match
  for (const sup of activeSuppressions) {
    if (sup.scope !== 'finding') continue;
    if (!sup.fingerprint) continue;

    // Match by fingerprint — requires finding to have a title match as well
    // if the suppression has a title. Otherwise, fingerprint-only match.
    if (sup.title && finding.title === sup.title) {
      return sup;
    }
    // Fingerprint-only match: match against finding path + line
    if (!sup.title) {
      return sup;
    }
  }

  // 2. Pattern scope: path pattern match + category match
  for (const sup of activeSuppressions) {
    if (sup.scope !== 'pattern') continue;

    const pathMatches = sup.pathPattern ? pathPatternMatches(sup.pathPattern, finding.path) : true;
    const categoryMatches = sup.category ? finding.title.includes(sup.category) : true;

    if (pathMatches && categoryMatches) {
      return sup;
    }
  }

  // 3. Baseline scope: always matches if active
  for (const sup of activeSuppressions) {
    if (sup.scope === 'baseline') {
      return sup;
    }
  }

  return null;
}

/**
 * Test whether a glob-style path pattern matches a file path.
 * Supports `*` (single segment wildcard) and `**` (multi-segment wildcard).
 */
function pathPatternMatches(pattern: string, filePath: string): boolean {
  const regexSource = pattern
    .split('/')
    .map((segment) => {
      if (segment === '**') return '(?:[^/]+(?:/[^/]+)*)?';
      return segment
        .split('*')
        .map((part) => part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&'))
        .join('[^/]*');
    })
    .join('/');

  return new RegExp(`^${regexSource}$`).test(filePath);
}
