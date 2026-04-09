# Deduplication & Tracking Upgrades Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Upgrade OpenReview's deduplication and tracking bundle so finding identity, per-run observation, comment projection, incremental review state, and webhook idempotency are all modeled separately and survive reruns, head movement, and partial publication safely.

**Architecture:** Keep the current review loop centered in `src/jobs/review-runner.ts`, `src/review/review-pipeline.ts`, `src/github/review-request.ts`, and `src/github/publisher.ts`, but split today's single fingerprint concept into three layers: canonical finding identity, per-run observation, and publication projection. Introduce additive SQLite tables and narrow helper modules first, dual-write/fallback to the current `path + severity + title` fingerprint and delivery-ID dedupe during rollout, then switch readers once the richer tracking state is verified.

**Tech Stack:** TypeScript ESM, Vitest, better-sqlite3, Octokit-based GitHub client, existing SQLite-backed review state store.

---

## Codebase Assessment

This area is **transitional but disciplined**.

- The current implementation is intentionally small and readable: finding identity is a 16-char SHA slice in `src/review/finding-fingerprint.ts`, reconciliation is a simple set diff in `src/review/finding-reconciler.ts`, and publication metadata is a hidden HTML block in `src/github/publisher.ts`.
- Persistence is already centralized in `src/storage/schema.ts`, `src/storage/store.ts`, `src/storage/mappers.ts`, and `src/storage/sqlite.ts`, which makes additive migrations realistic without introducing a new storage subsystem.
- Existing tests already cover runner dedupe, sticky publication behavior, repeated review lifecycles, and feedback fingerprints, so the safest path is to extend those tests instead of replacing the current loop.

## Current Implementation Baseline

Read these files before implementing any task in this plan:

- `src/review/finding-fingerprint.ts`
- `src/review/finding-reconciler.ts`
- `src/review/contracts.ts`
- `src/review/review-pipeline.ts`
- `src/jobs/review-runner.ts`
- `src/github/review-request.ts`
- `src/github/publisher.ts`
- `src/github/app-client.ts`
- `src/github/webhook-handler.ts`
- `src/storage/schema.ts`
- `src/storage/store.ts`
- `src/storage/mappers.ts`
- `src/storage/sqlite.ts`

These tests are the best anchors for the work:

- `tests/jobs/review-runner.test.ts`
- `tests/github/publisher.test.ts`
- `tests/github/review-lifecycle.test.ts`
- `tests/review/feedback-learning.test.ts`
- `tests/integration/m002-s01-review-lifecycle.test.ts`
- `tests/integration/m002-s03-repeated-trust.test.ts`
- `tests/integration/s01-review-loop.test.ts`

## External References To Ground The Design

- GitHub code scanning uses stable result matching via SARIF `partialFingerprints`, and warns that inconsistent paths create duplicate-open/close churn across runs: `https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/sarif-support-for-code-scanning`
- SARIF 2.1.0 explicitly separates result identity, fingerprints, logical locations, and `baselineState`, which is the right model for distinguishing persisting, moved, and absent findings instead of flattening everything into one hash: `https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/sarif-v2.1.0-errata01-os-complete.html`
- Hookdeck's idempotency guidance matches the webhook side of this repo: reserve the idempotency key before side effects, keep transport-level dedupe separate from business idempotency, and release or mark failed work when processing aborts: `https://hookdeck.com/webhooks/guides/implement-webhook-idempotency`
- reviewdog's reporters distinguish diff-filtered review projection from underlying diagnostics, which is a good precedent for keeping comment projection state separate from canonical finding identity: `https://github.com/reviewdog/reviewdog`

## Design Constraints For This Upgrade

- Keep each phase deployable on its own.
- Preserve the current `fingerprintFinding()` behavior as an explicit compatibility fallback until the new identity fields are available end-to-end.
- Do not make publication correctness depend on GitHub comment body parsing alone; persisted tracking state must become the source of truth.
- Keep transport dedupe on `webhook_deliveries.delivery_id` exactly as-is while adding a second, business-level idempotency key for review work.
- Prefer additive schema changes and dual-write rollouts over destructive table rewrites.
- Treat incremental diffing as opportunistic: use commit-range state when ancestry is intact, and fall back to full review with an explicit persisted reason when it is not.

## Proposed File-Level Changes

### New modules likely needed

- Create: `src/review/finding-identity.ts`
  Purpose: compute structured identity parts from a `ReviewFinding` plus optional surrounding context.
- Create: `tests/review/finding-identity.test.ts`
- Create: `tests/review/finding-fingerprint.test.ts`
- Create: `tests/review/finding-reconciler.test.ts`

### Existing modules to extend

- Modify: `src/review/contracts.ts`
  Add explicit tracking types for canonical identity, per-run observation, reconciliation outcomes, incremental diff mode, and work-unit idempotency.
- Modify: `src/review/finding-fingerprint.ts`
  Keep compatibility wrapper, but source fingerprints from structured identity when available.
- Modify: `src/review/finding-reconciler.ts`
  Replace set-diff reconciliation with typed states: `new`, `persisting`, `moved`, `mutated`, `gone_fixed`, `gone_removed`, and `ambiguous`.
- Modify: `src/review/review-pipeline.ts`
  Return observation metadata, not just index-to-fingerprint maps.
- Modify: `src/jobs/review-runner.ts`
  Load prior completed run state, choose incremental or full diff mode, reserve a business work unit, persist review tracking results, and handle ancestry loss.
- Modify: `src/github/review-request.ts`
  Accept an optional commit-range diff override and expose diff provenance in the built request.
- Modify: `src/github/app-client.ts`
  Surface comparison metadata needed to detect ancestry loss and record which SHAs were reviewed.
- Modify: `src/github/publisher.ts`
  Store and consume publication projection keys separately from finding identity; stop deriving long-term identity from `path:line:title` comment metadata.
- Modify: `src/github/webhook-handler.ts`
  Keep delivery-ID dedupe, but rely on runner-level work-unit reservation for business idempotency.
- Modify: `src/storage/schema.ts`
  Add tables/columns for finding history, finding observations, work-unit reservations, and reviewed commit-range metadata.
- Modify: `src/storage/store.ts`
  Add minimal store APIs for the new tables plus dual-write helpers.
- Modify: `src/storage/mappers.ts`
  Map new rows and keep compatibility behavior for legacy records.
- Modify: `src/storage/sqlite.ts`
  Re-export new store types.
- Modify: `tests/jobs/review-runner.test.ts`
- Modify: `tests/github/publisher.test.ts`
- Modify: `tests/github/review-lifecycle.test.ts`
- Modify: `tests/review/feedback-learning.test.ts`
- Modify: `tests/integration/m002-s01-review-lifecycle.test.ts`
- Modify: `tests/integration/m002-s03-repeated-trust.test.ts`
- Modify: `tests/integration/s01-review-loop.test.ts`

## Target Data Model

Add the new model incrementally instead of replacing `review_runs` semantics in one step.

### 1. Canonical finding identity

Persist a structured identity object with these parts:

- `ruleKey`: stable issue or check type. Prefer a future explicit rule/check ID; until then normalize from title and optional security taxonomy.
- `primaryLocation`: normalized repo path plus optional symbol or structural anchor when available.
- `snippetHash`: normalized snippet hash from the nearest changed or reported code region.
- `contextHash`: normalized local context window hash used as a tie-breaker.
- `legacyFingerprint`: current `sha256(path + severity + title)[0:16]` fallback for migration and comparison.

### 2. Per-run observation

Persist one observation row per finding emitted in one review run with:

- `review_run_id`
- `ordinal`
- serialized `ReviewFinding`
- canonical identity JSON
- observed path and line
- reconciliation status for this run
- matched prior finding ID when known

### 3. Tracked finding lifecycle

Persist one long-lived finding row per logical issue with:

- stable `finding_id`
- repository and pull request scope
- canonical identity JSON
- first seen run
- last seen run
- current status
- latest observation summary JSON

### 4. Work-unit idempotency

Persist a review work-unit reservation separate from webhook delivery dedupe.

Recommended key shape:

- repository
- pull request number
- target head SHA
- trigger source
- interaction intent or automatic run marker
- path scope when present
- diff mode and effective base SHA

This allows two deliveries to map to one logical review job while still letting intentional reruns create distinct work when the work-unit key changes.

### 5. Incremental review provenance

Persist enough provenance to know what was actually reviewed:

- `base_head_sha`
- `reviewed_head_sha`
- `diff_mode` (`incremental` or `full`)
- `diff_fallback_reason` (`no_prior_run`, `compare_unsupported`, `ancestry_lost`, `compare_failed`, `manual_rerun`, or `none`)

## Migration Order

Apply schema and behavior in this order:

1. Add new tables and nullable columns only. Do not remove or repurpose existing delivery or publication columns yet.
2. Dual-write new identity, observation, and work-unit rows while still populating current fingerprint metadata.
3. Switch reconciliation and publisher reads to the new store APIs.
4. Keep comment-body metadata backward-compatible for at least one release window, but stop treating it as authoritative.
5. Only after end-to-end tests pass, reduce reliance on the legacy fingerprint in matching logic.

## Rollout And Fallback Strategy

Use a five-phase rollout with compatibility checkpoints.

1. Identity foundation.
2. Reconciliation state machine.
3. Storage and dual-write persistence.
4. Incremental diff state and work-unit idempotency.
5. Publisher projection switch and integration hardening.

Fallback rules during rollout:

- If structured identity cannot be computed, use the current `fingerprintFinding()` fallback.
- If commit comparison fails or the previous reviewed head is not an ancestor, perform a full review and persist the fallback reason.
- If new tracking rows are absent for an old run, keep parsing the hidden publisher metadata block so reruns remain inspectable.
- If work-unit reservation hits a unique constraint, return the existing run instead of scheduling duplicate work.

## Phase 1: Identity Foundation

### Task 1: Introduce structured finding identity computation

**Files:**
- Create: `src/review/finding-identity.ts`
- Create: `tests/review/finding-identity.test.ts`
- Modify: `src/review/contracts.ts`
- Inspect for reuse: `src/review/finding-fingerprint.ts`, `src/review/path-normalizer.ts`

**Step 1: Write the failing test**

Add tests for:

- stable identity when line numbers shift but the surrounding finding is the same
- identity stability across title wording changes when the normalized issue type and code anchor stay the same
- identity changes when the rule/check type or code anchor genuinely changes
- legacy fallback identity when only current `ReviewFinding` fields are available

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/finding-identity.test.ts`
Expected: FAIL because `src/review/finding-identity.ts` and the new contracts do not exist yet.

**Step 3: Write minimal implementation**

Implement a small module that exports:

- a structured `FindingIdentity` type
- a deterministic builder that normalizes path, title-derived rule key, optional symbol anchor, snippet hash, and context hash
- a serializer that produces a stable key string for persistence

Keep the first version deterministic and purely local. Do not add AST parsing or GitHub lookups in this task.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/finding-identity.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/review/finding-identity.test.ts src/review/finding-identity.ts src/review/contracts.ts
git commit -s -m "feat: add structured finding identity"
```

### Task 2: Make the existing fingerprint helper a compatibility wrapper

**Files:**
- Create: `tests/review/finding-fingerprint.test.ts`
- Modify: `src/review/finding-fingerprint.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `src/review/contracts.ts`

**Step 1: Write the failing test**

Cover:

- `fingerprintFinding()` still returns a stable short fingerprint for callers that expect it
- the fingerprint now prefers structured identity serialization when present
- pipeline output can return richer observation metadata alongside the compatibility fingerprint map

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/finding-fingerprint.test.ts`
Expected: FAIL because the helper still hashes only `path`, `severity`, and `title`.

**Step 3: Write minimal implementation**

Update `src/review/finding-fingerprint.ts` so that:

- legacy callers keep the same function names
- the short fingerprint is derived from structured identity when available
- the pipeline can emit observation records plus the existing `fingerprints` map for compatibility

Do not remove the current public API yet.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/finding-identity.test.ts tests/review/finding-fingerprint.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/review/finding-fingerprint.test.ts src/review/finding-fingerprint.ts src/review/review-pipeline.ts src/review/contracts.ts
git commit -s -m "feat: route fingerprints through structured identity"
```

## Phase 2: Reconciliation State Machine

### Task 3: Replace set-diff reconciliation with typed lifecycle outcomes

**Files:**
- Create: `tests/review/finding-reconciler.test.ts`
- Modify: `src/review/finding-reconciler.ts`
- Modify: `src/review/contracts.ts`

**Step 1: Write the failing test**

Cover:

- exact identity matches become `persisting`
- same issue moved to a different line or path anchor becomes `moved`
- same anchor but materially changed content becomes `mutated`
- absent finding in still-reviewed code becomes `gone_fixed`
- absent finding in removed code becomes `gone_removed`
- multiple plausible prior matches become `ambiguous`

Use small synthetic finding lists instead of integration fixtures.

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/finding-reconciler.test.ts`
Expected: FAIL because `src/review/finding-reconciler.ts` only returns `newFindings`, `persistingFindings`, and `resolvedFingerprints`.

**Step 3: Write minimal implementation**

Implement reconciler output that returns typed matches and unmatched cases. Keep matching deterministic:

- exact canonical identity match first
- relaxed match on rule key plus anchor plus snippet/context hashes second
- classify unmatched prior findings as `gone_fixed` or `gone_removed` based on reviewed file presence

Do not try to infer semantic fixes from LLM text.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/finding-reconciler.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/review/finding-reconciler.test.ts src/review/finding-reconciler.ts src/review/contracts.ts
git commit -s -m "feat: add typed finding reconciliation states"
```

## Phase 3: Storage And Dual-Write Persistence

### Task 4: Add additive schema for tracked findings, observations, and work units

**Files:**
- Modify: `src/storage/schema.ts`
- Modify: `src/storage/mappers.ts`
- Modify: `src/storage/store.ts`
- Modify: `src/storage/sqlite.ts`
- Modify: `tests/review/feedback-learning.test.ts`

**Step 1: Write the failing test**

Extend storage-focused coverage for:

- inserting and loading a tracked finding
- inserting observations for multiple runs against one finding
- reserving a review work unit by unique business key
- preserving the existing feedback fingerprint behavior unchanged

If the existing feedback test becomes crowded, add a focused store test block inside `tests/review/feedback-learning.test.ts` rather than inventing a broad new integration suite.

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/feedback-learning.test.ts`
Expected: FAIL on missing schema columns, tables, or store methods.

**Step 3: Write minimal implementation**

Add additive tables such as:

- `tracked_findings`
- `finding_observations`
- `review_work_units`

And additive columns on `review_runs` such as:

- `base_head_sha`
- `diff_mode`
- `diff_fallback_reason`
- `work_unit_key`

Use `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and `ensureColumn` patterns already used in `src/storage/schema.ts`.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/feedback-learning.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/schema.ts src/storage/mappers.ts src/storage/store.ts src/storage/sqlite.ts tests/review/feedback-learning.test.ts
git commit -s -m "feat: add tracking and work-unit storage"
```

### Task 5: Dual-write structured observations from the review pipeline into storage

**Files:**
- Modify: `src/review/review-pipeline.ts`
- Modify: `src/jobs/review-runner.ts`
- Modify: `src/storage/store.ts`
- Modify: `tests/jobs/review-runner.test.ts`

**Step 1: Write the failing test**

Add runner coverage for:

- completed runs persisting observation rows
- repeated runs matching to an existing tracked finding instead of creating a second logical finding
- legacy duplicate-by-head behavior remaining intact during dual-write

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/jobs/review-runner.test.ts`
Expected: FAIL because the runner does not currently persist tracking records.

**Step 3: Write minimal implementation**

Update the runner flow to:

- load the latest completed review run for the PR
- call the richer reconciler after pipeline output is available
- write tracked findings and observations in one store transaction
- keep returning the current external `ScheduleReviewResult` shape

Do not change publisher behavior yet.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/jobs/review-runner.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/review-pipeline.ts src/jobs/review-runner.ts src/storage/store.ts tests/jobs/review-runner.test.ts
git commit -s -m "feat: persist tracked findings from review runs"
```

## Phase 4: Incremental Diff State And Work-Unit Idempotency

### Task 6: Make incremental review stateful and explicit about fallback reasons

**Files:**
- Modify: `src/jobs/review-runner.ts`
- Modify: `src/github/app-client.ts`
- Modify: `src/github/review-request.ts`
- Modify: `src/storage/store.ts`
- Modify: `tests/jobs/review-runner.test.ts`

**Step 1: Write the failing test**

Cover:

- runner uses the last successfully reviewed head as incremental base when ancestry is intact
- runner falls back to full review when compare support is missing
- runner falls back to full review when compare throws or ancestry is lost
- fallback reason and effective base SHA are persisted on the run

Use mocked compare responses; do not require live Git history.

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/jobs/review-runner.test.ts`
Expected: FAIL because `getIncrementalDiff()` is not wired into review request construction or persisted state.

**Step 3: Write minimal implementation**

Thread commit-range state through the runner and request builder:

- compute `baseHeadSha` from the last completed run on the PR
- use `client.compareCommits()` only when base and head differ
- treat missing compare support, compare failure, or invalid ancestry as explicit `full` fallback reasons
- pass the chosen diff into `buildGitHubReviewRequest()` instead of always fetching the full PR diff

Keep full-diff behavior as the safe default.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/jobs/review-runner.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/jobs/review-runner.ts src/github/app-client.ts src/github/review-request.ts src/storage/store.ts tests/jobs/review-runner.test.ts
git commit -s -m "feat: track incremental review ranges"
```

### Task 7: Add business idempotency by review work unit

**Files:**
- Modify: `src/jobs/review-runner.ts`
- Modify: `src/github/webhook-handler.ts`
- Modify: `src/storage/store.ts`
- Modify: `tests/jobs/review-runner.test.ts`
- Modify: `tests/integration/m002-s03-repeated-trust.test.ts`

**Step 1: Write the failing test**

Cover:

- two different webhook deliveries for the same automatic review work unit return the same run
- command-triggered reruns can still create distinct work units when the intent demands a new review
- duplicate work-unit reservation happens before expensive review execution

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/jobs/review-runner.test.ts tests/integration/m002-s03-repeated-trust.test.ts`
Expected: FAIL because only transport-level dedupe and repo/pr/headSha duplicate checks exist today.

**Step 3: Write minimal implementation**

Add a deterministic work-unit key builder in the runner, reserve it in storage before collecting context, and return the reserved run when the same logical work is already in flight or completed.

Keep `webhook_deliveries.delivery_id` handling unchanged so transport dedupe still works independently.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/jobs/review-runner.test.ts tests/integration/m002-s03-repeated-trust.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/jobs/review-runner.ts src/github/webhook-handler.ts src/storage/store.ts tests/jobs/review-runner.test.ts tests/integration/m002-s03-repeated-trust.test.ts
git commit -s -m "feat: add review work-unit idempotency"
```

## Phase 5: Publication Projection Separation

### Task 8: Separate comment projection state from finding identity in the publisher

**Files:**
- Modify: `src/github/publisher.ts`
- Modify: `src/storage/store.ts`
- Modify: `src/storage/schema.ts`
- Modify: `tests/github/publisher.test.ts`
- Modify: `tests/github/review-lifecycle.test.ts`

**Step 1: Write the failing test**

Cover:

- publisher uses tracked finding IDs or projection keys instead of `path:line:title` comment metadata as the authoritative identity
- reruns with moved or mutated findings update or supersede the correct publication state
- old hidden metadata remains parseable for legacy comments during rollout

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/github/publisher.test.ts tests/github/review-lifecycle.test.ts`
Expected: FAIL because publisher metadata currently stores only `sha` and `path:line:title` strings.

**Step 3: Write minimal implementation**

Persist projection state separately from canonical identity. Recommended shape:

- projection target type (`summary` or `inline`)
- tracked `finding_id`
- review run ID
- GitHub comment ID or check-run linkage
- projection status (`active`, `superseded`, `deleted`, `failed`)

Leave the hidden comment block in place for debugging and backward compatibility, but stop using it as the primary matching mechanism.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/github/publisher.test.ts tests/github/review-lifecycle.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/github/publisher.ts src/storage/schema.ts src/storage/store.ts tests/github/publisher.test.ts tests/github/review-lifecycle.test.ts
git commit -s -m "feat: track publication projections separately"
```

## Phase 6: End-To-End Hardening

### Task 9: Verify the full repeated-review lifecycle with moved, fixed, and deduped work

**Files:**
- Modify: `tests/integration/m002-s01-review-lifecycle.test.ts`
- Modify: `tests/integration/s01-review-loop.test.ts`
- Modify: `tests/jobs/review-runner.test.ts`
- Modify: `tests/github/publisher.test.ts`

**Step 1: Write the failing test**

Add integration scenarios for:

- first run creates tracked findings and publications
- second run on a new head marks prior inline publication superseded while preserving one logical finding identity
- full-review fallback after compare failure does not duplicate tracked findings
- duplicate deliveries are ignored at transport level and duplicate work units are ignored at business level

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/integration/m002-s01-review-lifecycle.test.ts tests/integration/s01-review-loop.test.ts`
Expected: FAIL until the full tracking and publication flow is wired together.

**Step 3: Write minimal implementation**

Finish the remaining glue only if tests still expose gaps:

- missing store reads in runner or publisher
- legacy-fallback handling for old runs
- incorrect status classification between `gone_fixed` and `gone_removed`

Do not widen scope beyond deduplication and tracking.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/integration/m002-s01-review-lifecycle.test.ts tests/integration/s01-review-loop.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/integration/m002-s01-review-lifecycle.test.ts tests/integration/s01-review-loop.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts
git commit -s -m "test: verify tracking lifecycle across reruns"
```

## Final Verification Gate

After all tasks are complete, run the full verification set before claiming the bundle is finished.

Run: `npm test -- tests/review/finding-identity.test.ts tests/review/finding-fingerprint.test.ts tests/review/finding-reconciler.test.ts tests/review/feedback-learning.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts tests/integration/m002-s03-repeated-trust.test.ts tests/integration/s01-review-loop.test.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

Run: `npm run lint`
Expected: PASS or only pre-existing unrelated findings.

## Notes For The Implementer

- Keep the first identity builder purely deterministic and local. If symbol extraction is needed later, add it behind optional fields instead of blocking the migration.
- Prefer store transactions for work-unit reservation plus run creation so duplicate logical work cannot race into two runs.
- Do not break existing hidden summary metadata parsing until all publisher tests for legacy comments still pass.
- Do not remove `fingerprints` from `PipelineResult` in the first pass; mark it as compatibility data while new observation fields become authoritative.

Plan complete and saved to `docs/plans/2026-04-08-deduplication-tracking-upgrades.md`. Two execution options:

**1. Subagent-Driven (this session)** - I dispatch fresh subagent per task, review between tasks, fast iteration

**2. Parallel Session (separate)** - Open new session with executing-plans, batch execution with checkpoints

Which approach?
