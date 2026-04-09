# Learning & Memory Upgrades Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace OpenReview's scalar gotcha learning with governed memory that combines static repo rules, learned preferences, exact suppression records, session-scoped memory, and exemplar-backed reranking without breaking the current review flow.

**Architecture:** Keep the existing review pipeline centered on `src/github/review-request.ts`, `src/cli/local-review-request.ts`, `src/review/review-gotchas.ts`, and the SQLite-backed state store. Introduce governed memory incrementally behind new storage records and narrow review-layer helpers, dual-read from `repo_gotchas` during rollout, and only wire reranking and suppression filtering after the new lifecycle/state model is covered by tests.

**Tech Stack:** TypeScript ESM, Vitest, better-sqlite3, existing SQLite migrations in `src/storage/schema.ts`, existing review prompt/request contracts, GitHub publication state already tracked in `review_publications`.

---

## Codebase Assessment

This area is **transitional but disciplined**.

- Review memory and gotcha logic already live in small focused modules: `src/review/review-memory.ts`, `src/review/review-memory-retrieval.ts`, `src/review/review-gotchas.ts`, and `src/review/repo-rules.ts`.
- Storage already accepts incremental migrations through `src/storage/schema.ts` and direct store methods in `src/storage/store.ts`.
- Feedback and publication state already exist and have real contract coverage in `tests/review/feedback-learning.test.ts`, `tests/integration/m005-s04-feedback-learning.test.ts`, and `tests/github/publisher.test.ts`.
- The right implementation is a staged replacement of the current `repo_gotchas` confidence model, not a clean-slate memory subsystem.

## Current Implementation Baseline

Read these files before implementing any task in this bundle:

- `src/review/review-gotchas.ts`
- `src/review/review-memory-retrieval.ts`
- `src/review/review-memory.ts`
- `src/review/repo-rules.ts`
- `src/review/contracts.ts`
- `src/review/prompt.ts`
- `src/github/review-request.ts`
- `src/cli/local-review-request.ts`
- `src/github/publisher.ts`
- `src/storage/schema.ts`
- `src/storage/store.ts`
- `src/storage/mappers.ts`

These existing tests are the best anchors for this work:

- `tests/review/review-memory-retrieval.test.ts`
- `tests/review/review-memory.test.ts`
- `tests/review/feedback-learning.test.ts`
- `tests/github/publisher.test.ts`
- `tests/integration/m004-s02-memory-usefulness.test.ts`
- `tests/integration/m005-s04-feedback-learning.test.ts`

## Upgrade Constraints

- Keep the current `repo_gotchas` behavior available as a compatibility fallback until governed memory is proven by tests.
- Do not move repo rules out of `.openreview/rules.md`; treat that file as the static authoritative rule input.
- Do not build a broad admin UI first. Land storage, lifecycle, retrieval, and reranking primitives before any operator workflow UI.
- Prefer deterministic lifecycle rules over opaque scoring. Every learned item must have provenance, timestamps, and explicit status.
- Separate three suppression layers from the start: baseline hiding, exact-instance suppression, and pattern memory.
- Use stronger evidence than the current `+0.1` reinforcement model. Exact maintainer outcomes and finding-targeted feedback must outweigh generic helpful or not-helpful signals.
- Replace the single `0.95^weeks` decay with type-aware freshness rules: static rules do not decay, session memory expires by scope, suppressions expire by policy, and learned patterns age based on verification and contradiction state.

## Target End State

This bundle should converge on four governed memory inputs plus one deterministic consumer:

1. `Static rule store`
   Sources: `.openreview/rules.md` plus approved promoted rules stored in SQLite.
2. `Learning store`
   Sources: explicit maintainer feedback, aggregated pattern evidence, contradiction history, and session-scoped notes.
3. `Suppression store`
   Sources: exact finding suppressions and baseline/pattern suppression records with reason, actor, timestamp, expiry, scope, and status.
4. `Exemplar store`
   Sources: published findings and later maintainer outcomes, stored as small review examples for reranking.
5. `Finding reranker`
   Consumer that applies suppression first, then promotes or demotes findings using matching rules, learning records, and exemplars.

## Required Lifecycle Model

Implement the lifecycle explicitly instead of embedding it in one scalar confidence field.

### Memory item types

- `static_rule`
- `learned_preference`
- `pattern_memory`
- `session_memory`
- `suppression`
- `exemplar`

### Memory statuses

- `active`
- `provisional`
- `approved`
- `contradicted`
- `expired`
- `revoked`

### Suppression scopes

- `baseline`
  Meaning: broad hiding rule for a known noisy class.
- `finding`
  Meaning: exact instance suppression keyed by fingerprint/path/line when available.
- `pattern`
  Meaning: reusable suppression pattern, usually narrower than baseline.

### Freshness rules

- `static_rule`: no decay; only changes when file content or approval state changes.
- `session_memory`: active only for the current review session or current `headSha`; expires automatically afterward.
- `suppression`: active until `expiresAt` or explicit revocation; do not apply time decay while active.
- `learned_preference` and `pattern_memory`: freshness depends on evidence strength, recency, contradiction count, and whether the evidence was exact-finding or generic.
- `exemplar`: never directly suppresses; only reranking weight fades with age and contradiction.

## Weighted Evidence Rules

Use deterministic tiers rather than raw increments.

- `strong`: exact finding suppression, exact false-positive feedback with fingerprint/path/line, explicit accepted-risk on an exact finding, confirmed pattern promotion or revocation.
- `medium`: repeated path-scoped `false_positive`, `accepted_risk`, or `not_helpful` feedback without a fingerprint.
- `weak`: generic repo-level `helpful` or `not_helpful` feedback.

Strong signals should dominate weak ones even if weak signals are more frequent. Contradictions must reduce trust faster than ordinary age-based decay.

## Proposed File-Level Changes

### New modules likely needed

- Create: `src/review/review-learning-lifecycle.ts`
  Purpose: lifecycle state machine, evidence weighting, freshness evaluation, contradiction handling, promotion thresholds.
- Create: `src/review/review-governed-memory.ts`
  Purpose: assemble static rules, learned memories, active suppressions, and session memory into prompt-safe review context.
- Create: `src/review/review-finding-reranker.ts`
  Purpose: apply exact-instance suppression, baseline hiding, pattern-memory demotion, and exemplar-based reranking.
- Create: `tests/review/review-learning-lifecycle.test.ts`
- Create: `tests/review/review-governed-memory.test.ts`
- Create: `tests/review/review-finding-reranker.test.ts`

### Existing modules to extend

- Modify: `src/review/review-gotchas.ts`
  Keep as the compatibility facade during rollout, then narrow it to governed-memory adapters instead of owning confidence math.
- Modify: `src/review/review-memory-retrieval.ts`
  Add retrieval over learned memory and exemplars after storage exists.
- Modify: `src/review/review-memory.ts`
  Extend the repo-memory artifact so static rules and promoted rules can be surfaced alongside document memory.
- Modify: `src/review/repo-rules.ts`
  Add parsing and normalization helpers so `.openreview/rules.md` and promoted rules share one render path.
- Modify: `src/review/contracts.ts`
  Add governed-memory, suppression, exemplar, and reranker diagnostics types.
- Modify: `src/review/prompt.ts`
  Render static rules as authoritative and learned memory as bounded historical guidance.
- Modify: `src/github/review-request.ts`
  Assemble governed memory into hosted review requests.
- Modify: `src/cli/local-review-request.ts`
  Mirror hosted behavior for local review.
- Modify: `src/github/publisher.ts`
  Record exemplars and exact suppression provenance from published findings and later outcomes.
- Modify: `src/storage/schema.ts`
  Add new governed-memory tables while preserving `repo_gotchas` for migration and fallback.
- Modify: `src/storage/store.ts`
  Add CRUD/list helpers for governed memory, suppressions, exemplars, and promotion workflow.
- Modify: `src/storage/mappers.ts`
  Add row mappers for the new record types.

## Storage Design To Land

Do not replace `repo_gotchas` on day one. Add governed tables first, then dual-read.

### `review_learning_memories`

Store learned preferences and pattern memory.

- identity columns: `id`, `repository`, `installation_id`, `memory_kind`, `category`, `title`
- scope columns: `scope_kind`, `scope_value`, `head_sha`
- lifecycle columns: `status`, `verification_state`, `contradiction_count`, `expires_at`
- evidence columns: `evidence_weight`, `strong_signal_count`, `medium_signal_count`, `weak_signal_count`
- provenance columns: `source_kind`, `source_id`, `actor`, `reason`, `created_at`, `updated_at`, `last_observed_at`, `verified_at`
- payload columns: `description`, `file_pattern`, `metadata_json`

### `review_suppressions`

Store exact and broad suppression records separately from pattern learning.

- identity columns: `id`, `repository`, `installation_id`
- match columns: `scope`, `finding_fingerprint`, `path`, `line`, `category`, `title`, `pattern_key`
- lifecycle columns: `status`, `expires_at`, `revoked_at`
- provenance columns: `reason`, `actor`, `source_kind`, `source_id`, `created_at`, `updated_at`
- metadata columns: `metadata_json`

### `review_memory_exemplars`

Store examples used only for reranking.

- identity columns: `id`, `repository`, `installation_id`, `review_run_id`
- finding columns: `finding_fingerprint`, `path`, `line`, `severity`, `category`, `title`, `body_hash`
- outcome columns: `outcome_kind`, `status`, `feedback_category`
- provenance columns: `source_kind`, `source_id`, `created_at`, `updated_at`
- metadata columns: `metadata_json`

## Rollout Strategy

Use five phases.

1. Phase 1: add contracts and storage for governed memory with no behavior change.
2. Phase 2: dual-write new evidence and suppression state while still reading `repo_gotchas`.
3. Phase 3: switch request assembly to governed memory and render static rules versus learned memory separately.
4. Phase 4: add exact suppression plus exemplar-backed reranking.
5. Phase 5: add promotion workflow and retire direct confidence math from `review-gotchas.ts`.

Each phase must be shippable by itself and fall back cleanly to current behavior.

## Phase 1: Contracts And Storage Foundations

### Task 1: Add governed-memory contracts and lifecycle helpers

**Files:**
- Create: `src/review/review-learning-lifecycle.ts`
- Modify: `src/review/contracts.ts`
- Test: `tests/review/review-learning-lifecycle.test.ts`

**Step 1: Write the failing test**

Cover:

- lifecycle status transitions for `static_rule`, `session_memory`, `learned_preference`, `suppression`, and `exemplar`
- evidence weighting where one strong signal outweighs multiple weak signals
- contradiction handling that demotes or expires provisional memory faster than simple age decay
- freshness evaluation that leaves static rules unchanged and expires session memory by `headSha` or explicit session key

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-learning-lifecycle.test.ts`
Expected: FAIL because the lifecycle module and new contracts do not exist yet.

**Step 3: Write minimal implementation**

Add narrow types and helpers only:

- governed-memory record interfaces in `src/review/contracts.ts`
- evidence tier enum or string union
- deterministic helper functions in `src/review/review-learning-lifecycle.ts` for weight calculation, freshness, and contradiction evaluation

Do not wire the helpers into production retrieval yet.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/review-learning-lifecycle.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/contracts.ts src/review/review-learning-lifecycle.ts tests/review/review-learning-lifecycle.test.ts
git commit -s -m "feat: add governed memory lifecycle contracts"
```

### Task 2: Add governed-memory tables and row mappers

**Files:**
- Modify: `src/storage/schema.ts`
- Modify: `src/storage/store.ts`
- Modify: `src/storage/mappers.ts`
- Test: `tests/review/feedback-learning.test.ts`

**Step 1: Write the failing test**

Extend the existing feedback-learning contract coverage to assert:

- new store methods exist for learning memories, suppressions, and exemplars
- inserted records round-trip with provenance, lifecycle status, and timestamps intact
- `repo_gotchas` still initializes so old callers are not broken

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/feedback-learning.test.ts`
Expected: FAIL on missing schema/store behavior.

**Step 3: Write minimal implementation**

Add `CREATE TABLE IF NOT EXISTS` statements and direct store methods for:

- `review_learning_memories`
- `review_suppressions`
- `review_memory_exemplars`

Use `ensureColumn` only for additive changes. Do not remove or rewrite `repo_gotchas` in this phase.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/feedback-learning.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/schema.ts src/storage/store.ts src/storage/mappers.ts tests/review/feedback-learning.test.ts
git commit -s -m "feat: add governed memory storage tables"
```

### Task 3: Add dual-read migration hooks from `repo_gotchas`

**Files:**
- Modify: `src/storage/store.ts`
- Modify: `src/storage/mappers.ts`
- Test: `tests/review/feedback-learning.test.ts`

**Step 1: Write the failing test**

Add coverage for:

- converting an existing `repo_gotchas` row into a governed-memory compatibility record
- listing governed memory returns new-table rows first and falls back to mapped `repo_gotchas` rows when no new record exists
- old gotcha-only repos still return bounded learned context with no migration script required

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/feedback-learning.test.ts`
Expected: FAIL because the compatibility read path does not exist.

**Step 3: Write minimal implementation**

Add a store helper that materializes governed-memory records from `repo_gotchas` rows.

Compatibility mapping rules:

- `false_positive` and `not_helpful` gotchas become `pattern_memory` or `suppression` candidates depending on whether they are exact/path-scoped
- `accepted_risk` becomes a learned caution memory
- `convention` becomes a learned preference

Do not backfill the database yet; dual-read only.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/feedback-learning.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/store.ts src/storage/mappers.ts tests/review/feedback-learning.test.ts
git commit -s -m "feat: add gotcha compatibility migration reads"
```

## Phase 2: Governed Memory Assembly

### Task 4: Build governed-memory context assembly

**Files:**
- Create: `src/review/review-governed-memory.ts`
- Modify: `src/review/repo-rules.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-gotchas.ts`
- Test: `tests/review/review-governed-memory.test.ts`

**Step 1: Write the failing test**

Cover:

- static rules from `.openreview/rules.md` render as authoritative guidance
- learned memories render separately with provenance and bounded summaries
- provisional or contradicted records are included only when lifecycle helpers say they are still eligible
- exact suppressions are not rendered as broad policy text
- current `buildGotchaContext` callers still receive a compatible shape during rollout

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-governed-memory.test.ts`
Expected: FAIL because the governed-memory assembly module does not exist.

**Step 3: Write minimal implementation**

Implement one assembly entry point that accepts:

- repo rules content
- active learning-memory rows
- active suppression rows
- optional session memory rows

Return a compact governed-memory context that separates:

- `staticRules`
- `learnedGuidance`
- `activeSuppressions`
- `diagnostics`

Keep `src/review/review-gotchas.ts` as a wrapper that can project this data into the current gotcha prompt shape until downstream consumers are migrated.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/review-governed-memory.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/review-governed-memory.ts src/review/repo-rules.ts src/review/contracts.ts src/review/review-gotchas.ts tests/review/review-governed-memory.test.ts
git commit -s -m "feat: assemble governed review memory"
```

### Task 5: Replace scalar reinforcement and decay with weighted lifecycle updates

**Files:**
- Modify: `src/storage/store.ts`
- Modify: `src/review/review-gotchas.ts`
- Modify: `src/review/review-learning-lifecycle.ts`
- Test: `tests/review/feedback-learning.test.ts`
- Test: `tests/review/review-governed-memory.test.ts`

**Step 1: Write the failing test**

Add coverage for:

- strong exact-finding signals creating or reviving active suppression/pattern memory immediately
- repeated weak generic signals staying provisional unless reinforced
- contradictions reducing confidence eligibility faster than age alone
- `repo_gotchas` compatibility still returning context while new lifecycle state is written alongside it

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/feedback-learning.test.ts tests/review/review-governed-memory.test.ts`
Expected: FAIL on missing weighted update logic.

**Step 3: Write minimal implementation**

Update learning writes so feedback produces governed-memory evidence counters instead of only bumping `confidence` by `+0.1`.

Implementation rules:

- exact finding feedback writes strong evidence
- path-only feedback writes medium evidence
- generic repo feedback writes weak evidence
- contradictions increment `contradiction_count` and can move records to `contradicted` or `expired`
- keep updating `repo_gotchas` for compatibility until Phase 5 completes

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/feedback-learning.test.ts tests/review/review-governed-memory.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/store.ts src/review/review-gotchas.ts src/review/review-learning-lifecycle.ts tests/review/feedback-learning.test.ts tests/review/review-governed-memory.test.ts
git commit -s -m "feat: replace gotcha decay with weighted lifecycle state"
```

## Phase 3: Suppression State And Request Wiring

### Task 6: Add exact suppression records with lifecycle metadata

**Files:**
- Modify: `src/storage/store.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-governed-memory.ts`
- Test: `tests/review/review-governed-memory.test.ts`
- Test: `tests/integration/m005-s04-feedback-learning.test.ts`

**Step 1: Write the failing test**

Cover:

- creating suppression records with `reason`, `actor`, `timestamp`, `expiry`, `scope`, and `status`
- exact finding suppressions matching by fingerprint first, then path and line fallback
- expired suppressions no longer participating in prompt context or reranking inputs
- broad baseline suppressions never overwriting an exact finding suppression record

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/review-governed-memory.test.ts tests/integration/m005-s04-feedback-learning.test.ts`
Expected: FAIL because exact suppression records are not modeled end-to-end.

**Step 3: Write minimal implementation**

Add store and assembly support for three suppression scopes:

- `baseline`
- `finding`
- `pattern`

The request-side governed memory should surface only active baseline and pattern suppressions as guidance. Exact `finding` suppressions should be held for reranking/filtering, not printed as general rules.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-governed-memory.test.ts tests/integration/m005-s04-feedback-learning.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/store.ts src/review/contracts.ts src/review/review-governed-memory.ts tests/review/review-governed-memory.test.ts tests/integration/m005-s04-feedback-learning.test.ts
git commit -s -m "feat: add governed suppression records"
```

### Task 7: Wire governed memory into hosted and local review request assembly

**Files:**
- Modify: `src/github/review-request.ts`
- Modify: `src/cli/local-review-request.ts`
- Modify: `src/review/prompt.ts`
- Modify: `src/review/contracts.ts`
- Test: `tests/review/feedback-learning.test.ts`
- Test: `tests/integration/m004-s02-memory-usefulness.test.ts`
- Test: `tests/integration/m005-s04-feedback-learning.test.ts`

**Step 1: Write the failing test**

Cover:

- review requests include static rules and learned guidance as separate prompt sections
- learned guidance is clearly labeled as bounded historical memory, not repo policy
- active suppressions are passed through diagnostics and exact suppressions stay internal to filtering
- stale or contradicted learning records are excluded from prompt assembly

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/feedback-learning.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m005-s04-feedback-learning.test.ts`
Expected: FAIL because request assembly still only knows about repo rules, feedback context, memory context, and gotcha context separately.

**Step 3: Write minimal implementation**

Thread governed memory into review request construction.

Prompt rendering requirements:

- render static rules first and label them as authoritative
- render learned guidance second and label it as historical and fallible
- cap learned entries to a small deterministic number
- include diagnostics fields only if already used elsewhere for review debugging

Keep the old gotcha section available during rollout if required by provider contract tests.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/feedback-learning.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m005-s04-feedback-learning.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/github/review-request.ts src/cli/local-review-request.ts src/review/prompt.ts src/review/contracts.ts tests/review/feedback-learning.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m005-s04-feedback-learning.test.ts
git commit -s -m "feat: wire governed memory into review requests"
```

## Phase 4: Exemplars And Finding Reranking

### Task 8: Persist exemplars from publication and maintainer outcomes

**Files:**
- Modify: `src/github/publisher.ts`
- Modify: `src/storage/store.ts`
- Modify: `src/storage/mappers.ts`
- Test: `tests/github/publisher.test.ts`
- Test: `tests/integration/m005-s04-feedback-learning.test.ts`

**Step 1: Write the failing test**

Cover:

- published findings create exemplar rows with review run provenance
- later maintainer feedback updates exemplar outcome state without duplicating the example unnecessarily
- exact finding feedback links by fingerprint when available, then path and line fallback
- superseded publications do not erase exemplar history

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/github/publisher.test.ts tests/integration/m005-s04-feedback-learning.test.ts`
Expected: FAIL because exemplar persistence is not implemented.

**Step 3: Write minimal implementation**

Record exemplars only from signals the current codebase already has:

- the finding body published in `publishReviewRun`
- review run identity
- later explicit feedback tied to that finding

Do not attempt full cross-run finding reconciliation in this phase.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/github/publisher.test.ts tests/integration/m005-s04-feedback-learning.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/github/publisher.ts src/storage/store.ts src/storage/mappers.ts tests/github/publisher.test.ts tests/integration/m005-s04-feedback-learning.test.ts
git commit -s -m "feat: persist review exemplars from publication outcomes"
```

### Task 9: Add deterministic finding reranker with suppression-first ordering

**Files:**
- Create: `src/review/review-finding-reranker.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-memory-retrieval.ts`
- Test: `tests/review/review-finding-reranker.test.ts`
- Test: `tests/review/review-memory-retrieval.test.ts`

**Step 1: Write the failing test**

Cover:

- exact `finding` suppressions remove only the matching finding
- `baseline` suppressions demote or hide findings by category/pattern without deleting unrelated findings
- exemplar matches can promote known-good findings or demote previously rejected patterns
- strong learned memory outranks weak exemplar matches when the two disagree
- reranking remains deterministic with stable tie breaks

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/review-finding-reranker.test.ts tests/review/review-memory-retrieval.test.ts`
Expected: FAIL because the reranker does not exist.

**Step 3: Write minimal implementation**

Implement a small deterministic reranker that runs in this order:

1. exact `finding` suppression filter
2. baseline and pattern suppression adjustment
3. learned-memory boosts or demotions
4. exemplar similarity boost or demotion
5. stable final sort

Limit the first implementation to exact title/category/path/fingerprint matching already available in current review data.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-finding-reranker.test.ts tests/review/review-memory-retrieval.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/review-finding-reranker.ts src/review/contracts.ts src/review/review-memory-retrieval.ts tests/review/review-finding-reranker.test.ts tests/review/review-memory-retrieval.test.ts
git commit -s -m "feat: add governed memory finding reranker"
```

## Phase 5: Promotion Workflow And Cleanup

### Task 10: Add promotion workflow for provisional patterns and approved rules

**Files:**
- Modify: `src/storage/store.ts`
- Modify: `src/review/repo-rules.ts`
- Modify: `src/review/review-governed-memory.ts`
- Test: `tests/review/review-governed-memory.test.ts`
- Test: `tests/review/feedback-learning.test.ts`

**Step 1: Write the failing test**

Cover:

- provisional pattern memory can be promoted to `approved`
- approved promoted rules render with static-rule priority, above learned guidance
- revoked or contradicted promoted rules stop rendering without deleting historical provenance
- promotion requires explicit actor and reason

**Step 2: Run tests to verify it fails**

Run: `npm test -- tests/review/review-governed-memory.test.ts tests/review/feedback-learning.test.ts`
Expected: FAIL because promotion and approval state are not implemented.

**Step 3: Write minimal implementation**

Add a store mutation for promotion or revocation and teach `src/review/repo-rules.ts` plus `src/review/review-governed-memory.ts` to merge approved promoted rules with `.openreview/rules.md` while preserving provenance.

Do not auto-edit `.openreview/rules.md`. Approved promoted rules should live in SQLite until a separate explicit export workflow is requested.

**Step 4: Run tests to verify it passes**

Run: `npm test -- tests/review/review-governed-memory.test.ts tests/review/feedback-learning.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/store.ts src/review/repo-rules.ts src/review/review-governed-memory.ts tests/review/review-governed-memory.test.ts tests/review/feedback-learning.test.ts
git commit -s -m "feat: add governed memory promotion workflow"
```

### Task 11: Remove direct scalar gotcha math from the hot path

**Files:**
- Modify: `src/review/review-gotchas.ts`
- Modify: `src/review/review-memory-retrieval.ts`
- Modify: `src/review/contracts.ts`
- Test: `tests/review/review-governed-memory.test.ts`
- Test: `tests/review/review-memory-retrieval.test.ts`
- Test: `tests/integration/m004-s02-memory-usefulness.test.ts`

**Step 1: Write the failing test**

Cover:

- governed memory is now the primary path for learning and suppression decisions
- `computeEffectiveConfidence` style behavior is no longer used for active selection
- fallback to mapped `repo_gotchas` still works only when governed records are absent
- current memory usefulness contracts remain green after the switch

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/review-governed-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: FAIL because the old gotcha code still owns the decision path.

**Step 3: Write minimal implementation**

Reduce `src/review/review-gotchas.ts` to compatibility helpers and move primary selection logic to governed-memory assembly and reranking. Keep the old table and mapping path only as a fallback until a later cleanup task removes it intentionally.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-governed-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/review-gotchas.ts src/review/review-memory-retrieval.ts src/review/contracts.ts tests/review/review-governed-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts
git commit -s -m "refactor: switch learning selection to governed memory"
```

## Final Verification

After all tasks above are complete, run the full targeted bundle verification before any PR:

`npm test -- tests/review/review-learning-lifecycle.test.ts tests/review/review-governed-memory.test.ts tests/review/review-finding-reranker.test.ts tests/review/review-memory-retrieval.test.ts tests/review/feedback-learning.test.ts tests/github/publisher.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m005-s04-feedback-learning.test.ts`

Expected:

- all tests PASS
- governed-memory contracts and reranker tests are green
- feedback-learning and publisher integrations remain green
- no requirement in this plan still depends on the scalar `0.95^weeks` curve as the primary behavior

## Notes For The Implementer

- Keep new tables additive. Do not delete `repo_gotchas` in this bundle.
- Prefer small migrations and direct store methods over generic abstractions.
- Keep prompt growth bounded. Suppression diagnostics can stay internal if they do not clearly help the model.
- Do not attempt full review-comment reconciliation or SARIF-style moved-finding matching in this bundle. The exemplar store should use only current publication and explicit feedback signals.
- Do not introduce embeddings for exemplars in the first pass. Exact and near-exact matching is enough for this rollout.
- If any task reveals that promotion UI is required immediately, stop and write a separate follow-up plan instead of inflating this bundle.

Plan complete and saved to `docs/plans/2026-04-08-learning-memory-upgrades.md`. Two execution options:

**1. Subagent-Driven (this session)** - I dispatch fresh subagent per task, review between tasks, fast iteration

**2. Parallel Session (separate)** - Open new session with executing-plans, batch execution with checkpoints

Which approach?
