import type {
  EvidenceCounts,
  EvidenceStrength,
  GovernedMemory,
  LifecycleEvent,
  MemoryLifecycleState,
} from './contracts.js';

// ---------------------------------------------------------------------------
// State machine transition table
// ---------------------------------------------------------------------------

/**
 * Deterministic lifecycle state machine for governed memory items.
 *
 * Terminal states: 'expired' and 'revoked' — no transitions out.
 * 'provisional' cannot be directly approved (must confirm first).
 */
const TRANSITIONS: Record<
  MemoryLifecycleState,
  Partial<Record<LifecycleEvent, MemoryLifecycleState>>
> = {
  provisional: {
    confirm: 'confirmed',
    contradict: 'contradicted',
    expire: 'expired',
    revoke: 'revoked',
  },
  confirmed: {
    approve: 'approved',
    contradict: 'contradicted',
    expire: 'expired',
    revoke: 'revoked',
  },
  approved: {
    contradict: 'contradicted',
    revoke: 'revoked',
  },
  contradicted: {
    confirm: 'confirmed',
    expire: 'expired',
    revoke: 'revoked',
  },
  expired: {},
  revoked: {},
};

/**
 * Apply a lifecycle event to a memory state, returning the next state.
 * If the transition is not valid, returns the current state unchanged.
 */
export function transitionState(
  current: MemoryLifecycleState,
  event: LifecycleEvent,
): MemoryLifecycleState {
  return TRANSITIONS[current][event] ?? current;
}

// ---------------------------------------------------------------------------
// Evidence weight computation
// ---------------------------------------------------------------------------

/**
 * Derive overall evidence strength from individual signal counts.
 *
 * Strong signals dominate: a single strong signal outweighs any number of
 * medium or weak signals. Medium signals outweigh weak ones.
 */
export function computeEvidenceWeight(counts: EvidenceCounts): EvidenceStrength {
  if (counts.strong > 0) {
    return 'strong';
  }
  if (counts.medium > 0) {
    return 'medium';
  }
  return 'weak';
}

// ---------------------------------------------------------------------------
// Freshness evaluation
// ---------------------------------------------------------------------------

/** Session memory expires after this many milliseconds (24 hours). */
const SESSION_MEMORY_TTL_MS = 24 * 60 * 60 * 1000;

/** Learned preferences and general memories go stale after this many days. */
const STALE_THRESHOLD_DAYS = 30;

/**
 * Evaluate the freshness of a governed memory item.
 *
 * Freshness rules by kind:
 * - static_rule: always fresh (no decay).
 * - session_memory: fresh within 24h of updatedAt, otherwise expired.
 * - All others: expired if past expiresAt, stale if not updated within
 *   STALE_THRESHOLD_DAYS, otherwise fresh.
 */
export function evaluateFreshness(
  memory: GovernedMemory,
  now?: Date,
): 'fresh' | 'stale' | 'expired' {
  const currentTime = now ?? new Date();
  const updatedAt = new Date(memory.updatedAt);

  // Static rules never decay
  if (memory.kind === 'static_rule') {
    return 'fresh';
  }

  // Check explicit expiration first
  if (memory.expiresAt) {
    const expiresAt = new Date(memory.expiresAt);
    if (currentTime >= expiresAt) {
      return 'expired';
    }
  }

  // Session memory: short-lived TTL
  if (memory.kind === 'session_memory') {
    const elapsed = currentTime.getTime() - updatedAt.getTime();
    return elapsed <= SESSION_MEMORY_TTL_MS ? 'fresh' : 'expired';
  }

  // All other kinds: stale if not updated within threshold
  const daysSinceUpdate = (currentTime.getTime() - updatedAt.getTime()) / (24 * 60 * 60 * 1000);

  if (daysSinceUpdate > STALE_THRESHOLD_DAYS) {
    return 'stale';
  }

  return 'fresh';
}

// ---------------------------------------------------------------------------
// Contradiction detection
// ---------------------------------------------------------------------------

/**
 * Detect whether two governed memory items contradict each other.
 *
 * A contradiction exists when:
 * 1. Both items share the same scope (repo/org/global)
 * 2. Their content overlaps significantly (shared meaningful tokens)
 * 3. They provide conflicting guidance (different kinds or opposite directives)
 *
 * Identical content is NOT a contradiction — it's reinforcement.
 */
export function detectContradiction(existing: GovernedMemory, incoming: GovernedMemory): boolean {
  // Different scopes cannot contradict
  if (existing.scope !== incoming.scope) {
    return false;
  }

  // Identical content is reinforcement, not contradiction
  if (normalizeContent(existing.content) === normalizeContent(incoming.content)) {
    return false;
  }

  // Check for meaningful content overlap
  const existingTokens = extractMeaningfulTokens(existing.content);
  const incomingTokens = extractMeaningfulTokens(incoming.content);

  const overlap = countOverlap(existingTokens, incomingTokens);
  const minSize = Math.min(existingTokens.size, incomingTokens.size);

  if (minSize === 0) {
    return false;
  }

  // Require significant overlap (at least 30% of the smaller token set)
  const overlapRatio = overlap / minSize;
  if (overlapRatio < 0.3) {
    return false;
  }

  // If kinds conflict (e.g., suppression vs learned_preference), that's contradictory
  if (existing.kind !== incoming.kind) {
    return true;
  }

  // Same kind + significant overlap + different content = contradiction
  return true;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function normalizeContent(content: string): string {
  return content.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Stop words excluded from contradiction detection token matching. */
const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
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
  'need',
  'must',
  'to',
  'of',
  'in',
  'for',
  'on',
  'with',
  'at',
  'by',
  'from',
  'and',
  'or',
  'but',
  'not',
  'no',
  'if',
  'when',
  'then',
  'that',
  'this',
  'it',
  'its',
  'they',
  'them',
  'their',
  'we',
  'our',
  'you',
  'your',
]);

function extractMeaningfulTokens(content: string): ReadonlySet<string> {
  const tokens = content
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
  return new Set(tokens);
}

function countOverlap(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  let matches = 0;
  for (const token of left) {
    if (right.has(token)) {
      matches += 1;
    }
  }
  return matches;
}

// ---------------------------------------------------------------------------
// Evidence update helper (Task 5)
// ---------------------------------------------------------------------------

/**
 * Apply an evidence signal to a governed memory item, returning an updated copy.
 *
 * - Increments the appropriate evidence counter (strong/medium/weak).
 * - If `isContradiction` is true, transitions the lifecycle state via 'contradict'.
 * - Recomputes overall evidence weight from the updated counts.
 * - Updates the `updatedAt` timestamp.
 */
export function updateEvidence(
  memory: GovernedMemory,
  strength: EvidenceStrength,
  isContradiction?: boolean,
  now?: Date,
): GovernedMemory {
  const updatedCounts: EvidenceCounts = {
    strong: memory.evidenceCounts.strong + (strength === 'strong' ? 1 : 0),
    medium: memory.evidenceCounts.medium + (strength === 'medium' ? 1 : 0),
    weak: memory.evidenceCounts.weak + (strength === 'weak' ? 1 : 0),
  };

  const newLifecycleState = isContradiction
    ? transitionState(memory.lifecycleState, 'contradict')
    : memory.lifecycleState;

  const newEvidenceStrength = computeEvidenceWeight(updatedCounts);
  const timestamp = (now ?? new Date()).toISOString();

  return {
    ...memory,
    evidenceCounts: updatedCounts,
    evidenceStrength: newEvidenceStrength,
    lifecycleState: newLifecycleState,
    updatedAt: timestamp,
  };
}

/**
 * Determine evidence strength tier from feedback signal characteristics.
 *
 * - Exact finding feedback (has fingerprint + path + line) → strong
 * - Path-scoped feedback (has path but no fingerprint) → medium
 * - Generic repo-level feedback → weak
 */
export function classifyFeedbackStrength(feedback: {
  readonly findingFingerprint?: string;
  readonly findingPath?: string;
  readonly findingLine?: number;
}): EvidenceStrength {
  if (
    feedback.findingFingerprint &&
    feedback.findingPath &&
    typeof feedback.findingLine === 'number'
  ) {
    return 'strong';
  }
  if (feedback.findingPath) {
    return 'medium';
  }
  return 'weak';
}
