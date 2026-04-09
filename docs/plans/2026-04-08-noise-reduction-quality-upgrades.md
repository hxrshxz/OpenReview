# Noise Reduction & Quality Upgrades Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Upgrade OpenReview's noise-reduction and publication-quality stack from a score-and-regex filter into a staged verifier, actionability, dedupe, suppression, and dynamic-budget pipeline that reduces false positives without hiding critical findings.

**Architecture:** Keep the current review flow centered in `src/review/review-pipeline.ts`, preserve the canonical `ReviewFinding` provider contract, and add the new behavior as post-generation pipeline stages instead of widening the provider schema first. Replace scalar reflection with verifier outcomes, derive calibrated quality signals after generation, suppress repeated or non-actionable findings before publication, and convert the static top-7 cap into a ranked soft budget with overflow summaries for CLI and GitHub publishing.

**Tech Stack:** TypeScript ESM, Vitest, Zod, existing review pipeline/contracts, existing gotcha + fingerprint + publication storage infrastructure.

---

## Codebase Assessment

This area is **transitional but disciplined**.

- The core review flow is already separated into provider validation in `src/review/review-engine.ts`, pipeline orchestration in `src/review/review-pipeline.ts`, scalar reflection in `src/review/reflection.ts`, and deterministic gating in `src/review/quality-filter.ts`.
- The current implementation is intentionally simple and centralized, so the right approach is to add narrow helpers and preserve fallbacks instead of replacing the whole pipeline in one rewrite.
- `src/review/schema.ts` and `src/review/review-engine.ts` currently enforce a stable provider-facing result contract. This upgrade should keep that outer provider contract stable in the first pass and move richer noise-quality metadata into pipeline-only types and diagnostics.

## Current Implementation Baseline

These files define the current bundle and should be read before implementing any task:

- `src/review/reflection.ts`
- `src/review/quality-filter.ts`
- `src/review/contracts.ts`
- `src/review/review-pipeline.ts`
- `src/review/review-engine.ts`
- `src/review/schema.ts`
- `src/review/finding-fingerprint.ts`
- `src/review/finding-reconciler.ts`
- `src/review/review-gotchas.ts`
- `src/github/inline-publisher.ts`
- `src/github/publisher.ts`
- `src/cli/output-renderer.ts`
- `src/storage/store.ts`

These existing tests are the best anchors for the upgrade:

- `tests/review/quality-filter.test.ts`
- `tests/review/review-engine.test.ts`
- `tests/integration/m006-s01-noise-reduction.test.ts`
- `tests/integration/m006-s02-indexing-security.test.ts`

There is currently no dedicated unit test file for `src/review/reflection.ts`; add one before changing verifier behavior.

## Current Gaps To Close

- `src/review/reflection.ts` makes a second LLM call but only returns scalar `0-10` scores with a fixed threshold and hard cap.
- `src/review/quality-filter.ts` uses a fixed `confidence_weight * severity_weight >= 0.3` gate, nine regexes, and a static top-7 cap.
- `src/review/review-pipeline.ts` has no explicit actionability gate, no semantic/root-cause dedupe stage, and no historical suppression stage before publication.
- `src/github/inline-publisher.ts` and `src/cli/output-renderer.ts` still assume a fixed list of findings instead of a ranked list plus overflow summary.
- Existing feedback and gotcha infrastructure in `src/storage/store.ts` and `src/review/review-gotchas.ts` is useful, but it is not yet wired into a suppressor that operates on current findings before publication.

## Design Constraints For This Upgrade

- Keep the provider-facing review output contract stable in phase 1. Do not add verifier-only fields to provider JSON until the pipeline path is proven.
- Preserve the current confidence gate, regex noise filter, and static cap as explicit fallbacks until the new staged flow is passing the full noise/security integration suite.
- Never suppress critical scanner findings from `scanDiffForSecrets` or dependency vulnerabilities only because the learned suppressor or regex gate dislikes them.
- Prefer deterministic first-pass logic over new model calls where possible; the only new model behavior in this bundle should be the verifier replacing scalar reflection.
- Reuse existing repository feedback, gotchas, fingerprints, and publication metadata before introducing new persistence tables.
- Keep publication output bounded: when the dynamic budget trims results, surface the remainder as grouped overflow diagnostics, not silent drops.

## Proposed File-Level Changes

### New modules likely needed

- Create: `src/review/finding-verifier.ts`
  Purpose: factual verifier prompt, supported/unsupported/insufficient_evidence parsing, and verifier fallback behavior.
- Create: `src/review/finding-quality-signals.ts`
  Purpose: derive `pUseful` / `pTruePositive`-style post-generation signals, language/category buckets, threshold lookup, and structured suppression reasons.
- Create: `src/review/finding-dedupe.ts`
  Purpose: semantic/root-cause clustering, duplicate suppression, and historical suppression helpers.
- Create: `src/review/publication-budget.ts`
  Purpose: dynamic soft-cap planning, root-cause cluster ranking, overflow summarization, and inline/publication budget decisions.
- Create: `tests/review/reflection.test.ts`
- Create: `tests/review/finding-quality-signals.test.ts`
- Create: `tests/review/finding-dedupe.test.ts`
- Create: `tests/review/publication-budget.test.ts`

### Existing modules to extend

- Modify: `src/review/contracts.ts`
  Add pipeline-only verifier, suppression, clustering, and publication-budget types.
- Modify: `src/review/reflection.ts`
  Convert the current scalar reflection facade into a compatibility wrapper over the new verifier.
- Modify: `src/review/quality-filter.ts`
  Replace regex-only filtering with layered gating while keeping regexes as the first cheap pass.
- Modify: `src/review/review-pipeline.ts`
  Wire stages in the order: generate -> verify -> actionability -> dedupe/suppress -> budget -> merge/publish.
- Modify: `src/review/finding-reconciler.ts`
  Expand it from simple new/persisting split into a reusable historical suppression input for the pipeline.
- Modify: `src/review/review-gotchas.ts`
  Reuse gotcha confidence/path hints as suppressor inputs instead of prompt-only context.
- Modify: `src/review/schema.ts`
  Only if phase 1 needs new normalized diagnostics fields that appear in JSON output; otherwise keep schema unchanged deliberately.
- Modify: `src/review/review-engine.ts`
  Keep provider contract stable; only update exports if new pipeline helper types need to be surfaced.
- Modify: `src/review/prompt.ts`
  Tighten generation instructions so findings require concrete trigger scenarios and actionable evidence before they ever reach the verifier.
- Modify: `src/github/inline-publisher.ts`
  Publish only the selected budgeted findings and surface clustered overflow counts.
- Modify: `src/github/publisher.ts`
  Include overflow summary and publication diagnostics in summary comments/metadata.
- Modify: `src/cli/output-renderer.ts`
  Render clustered overflow summaries instead of pretending trimmed findings never existed.
- Modify: `src/storage/store.ts`
  Reuse publication fingerprints and feedback aggregates as historical suppressor inputs; only add queries/columns if the current API cannot provide them cleanly.
- Modify: `tests/review/quality-filter.test.ts`
- Modify: `tests/review/review-engine.test.ts` only if export or contract boundaries change.
- Modify: `tests/integration/m006-s01-noise-reduction.test.ts`
- Modify: `tests/integration/m006-s02-indexing-security.test.ts`

## Rollout Strategy

Use a four-phase rollout with verification gates between phases.

1. Phase 1: verifier and quality-signal foundations.
2. Phase 2: layered gating, semantic dedupe, and historical suppression.
3. Phase 3: dynamic publication budgeting and overflow reporting.
4. Phase 4: threshold calibration, rollout hardening, and end-to-end verification.

Each phase must preserve a deterministic fallback to the current behavior until its replacement path is fully covered by tests.

## Phase 1: Verifier And Quality-Signal Foundations

### Task 1: Add pipeline-only quality and suppression contracts

**Files:**
- Modify: `src/review/contracts.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`
- Inspect while editing: `src/review/review-pipeline.ts`, `src/review/quality-filter.ts`

**Step 1: Write the failing test**

Add integration assertions for the new pipeline metadata shape rather than provider JSON shape. Cover:

- verifier outcome counts
- suppression breakdown by stage
- publication budget counts
- overflow summary metadata presence when findings are trimmed

Do not widen the provider output schema in this step.

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/integration/m006-s01-noise-reduction.test.ts`
Expected: FAIL because `PipelineResult` does not yet expose the new verifier/suppression/budget diagnostics.

**Step 3: Write minimal implementation**

Extend `PipelineResult` and related helper types in `src/review/contracts.ts` with narrow internal-only structures, for example:

- verifier outcomes: `supported | unsupported | insufficient_evidence`
- suppression reasons: `confidence | regex_noise | actionability | evidence | duplicate | historical | severity | budget`
- publication budget summary: kept count, overflow count, cluster summaries

Keep these types optional so existing callers do not break while later tasks are in flight.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/integration/m006-s01-noise-reduction.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/contracts.ts tests/integration/m006-s01-noise-reduction.test.ts
git commit -s -m "feat: add review quality pipeline contracts"
```

### Task 2: Add dedicated verifier tests before changing reflection behavior

**Files:**
- Create: `tests/review/reflection.test.ts`
- Inspect for compatibility: `src/review/reflection.ts`

**Step 1: Write the failing test**

Create focused unit tests for the current reflection module that lock down the replacement behavior. Cover:

- parsing supported / unsupported / insufficient_evidence verifier outcomes from raw JSON
- tolerating fenced JSON and leading prose the same way the current parser tolerates it
- fallback behavior when the verifier call throws or returns malformed JSON
- preserving original finding order until later ranking stages decide otherwise

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/reflection.test.ts`
Expected: FAIL because the new tests reference verifier outcomes that `src/review/reflection.ts` does not implement yet.

**Step 3: Write minimal implementation**

Add only the parser-level scaffolding needed so the tests can compile:

- raw outcome entry parsing
- a typed `VerificationOutcome` union
- compatibility return values for malformed responses

Do not swap the whole pipeline to the new verifier in this task.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/reflection.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/review/reflection.test.ts src/review/reflection.ts
git commit -s -m "test: cover verifier-compatible reflection parsing"
```

### Task 3: Introduce a factual verifier module and replace scalar reflection

**Files:**
- Create: `src/review/finding-verifier.ts`
- Modify: `src/review/reflection.ts`
- Modify: `src/review/review-pipeline.ts`
- Test: `tests/review/reflection.test.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`

**Step 1: Write the failing test**

Extend the new reflection test file and the integration test to cover:

- verifier outcomes mapped to kept vs dropped findings
- `unsupported` findings dropped before the quality filter
- `insufficient_evidence` findings retained only for later actionability/confidence review, not treated as fully verified
- graceful fallback to the legacy behavior when the verifier LLM call fails

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/reflection.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: FAIL because the pipeline still expects numeric scores and `src/review/finding-verifier.ts` does not exist.

**Step 3: Write minimal implementation**

Implement `src/review/finding-verifier.ts` as the factual-verifier stage.

It should:

- send findings plus bounded diff context to the verifier LLM
- return one of `supported`, `unsupported`, `insufficient_evidence` per finding
- attach terse reasons/evidence snippets for diagnostics only
- treat parse/call failure as a soft failure that preserves findings and emits warnings

Then update `src/review/reflection.ts` to become a compatibility facade over the verifier and update `src/review/review-pipeline.ts` to consume verifier outcomes instead of numeric score thresholds.

Keep the public option name compatibility in the first pass if current callers still pass `reflectionScoreThreshold`; translate it internally rather than breaking existing APIs mid-rollout.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/reflection.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/finding-verifier.ts src/review/reflection.ts src/review/review-pipeline.ts tests/review/reflection.test.ts tests/integration/m006-s01-noise-reduction.test.ts
git commit -s -m "feat: replace reflection scores with verifier outcomes"
```

### Task 4: Add derived quality signals and threshold lookup

**Files:**
- Create: `src/review/finding-quality-signals.ts`
- Modify: `src/review/quality-filter.ts`
- Test: `tests/review/finding-quality-signals.test.ts`
- Test: `tests/review/quality-filter.test.ts`

**Step 1: Write the failing test**

Cover:

- deriving a language bucket from file paths such as `.ts`, `.tsx`, `.js`, `.py`, lockfiles, and unknown paths
- deriving a coarse category bucket from severity plus security metadata/title/body cues
- fallback thresholds by severity when repo/language/category overrides are absent
- internal `pUseful` / `pTruePositive` scores producing stable pass/fail decisions for known examples

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/finding-quality-signals.test.ts tests/review/quality-filter.test.ts`
Expected: FAIL because the new helper does not exist and the current quality filter only understands weighted confidence and regexes.

**Step 3: Write minimal implementation**

Implement one helper module that derives post-generation quality signals from a finding plus repository context. Include:

- language bucket derived from `finding.path`
- coarse category bucket such as `security | correctness | reliability | maintainability`
- deterministic threshold lookup order: repo override -> language override -> category override -> severity default
- compatibility mapping from existing `confidence` to an initial `pUseful` / `pTruePositive` estimate

Do not add these fields to the provider response schema yet. Keep them pipeline-only.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/finding-quality-signals.test.ts tests/review/quality-filter.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/finding-quality-signals.ts src/review/quality-filter.ts tests/review/finding-quality-signals.test.ts tests/review/quality-filter.test.ts
git commit -s -m "feat: add derived quality signals for review findings"
```

## Phase 2: Layered Gating, Dedupe, And Historical Suppression

### Task 5: Replace regex-only filtering with a layered actionability and evidence gate

**Files:**
- Modify: `src/review/quality-filter.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `src/review/prompt.ts`
- Test: `tests/review/quality-filter.test.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`

**Step 1: Write the failing test**

Expand quality-filter and integration coverage for:

- regexes acting only as the first cheap blocklist layer
- findings without a concrete trigger scenario or changed-code evidence being filtered by actionability/evidence gates even if they evade regexes
- security findings with explicit reproduction steps and OWASP/CWE metadata surviving the stricter actionability gate
- prompt guidance rejecting documentation/style/naming noise before it reaches the pipeline

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: FAIL because the current quality filter has no actionability/evidence stage and `src/review/prompt.ts` still allows more speculative output than this plan expects.

**Step 3: Write minimal implementation**

Update `src/review/quality-filter.ts` so the order becomes:

1. critical/scanner bypass rules
2. regex blocklist
3. calibrated confidence threshold using derived quality signals
4. actionability gate
5. evidence gate
6. severity filter

Actionability should require at least one of:

- concrete trigger scenario in `body`
- explicit `suggestion`
- `reproductionSteps`
- verifier status `supported`

Evidence should reject findings that only express vague improvement language without tying the problem to changed code.

Then tighten `src/review/prompt.ts` so the generation prompt already asks for concrete trigger scenarios and changed-code evidence. Keep the filter deterministic even if prompt quality regresses.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/quality-filter.ts src/review/review-pipeline.ts src/review/prompt.ts tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts
git commit -s -m "feat: add layered actionability and evidence gates"
```

### Task 6: Add semantic root-cause dedupe before publication

**Files:**
- Create: `src/review/finding-dedupe.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `src/review/finding-fingerprint.ts` only if existing fingerprints are too literal
- Test: `tests/review/finding-dedupe.test.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`

**Step 1: Write the failing test**

Cover:

- duplicate findings on adjacent lines with the same root cause collapsing into one kept finding plus cluster metadata
- distinct findings in the same file surviving when titles/bodies describe different trigger scenarios
- identical findings from multiple passes or scanners preferring the stronger severity/evidence version
- dedupe preserving critical/security findings when a lower-quality duplicate exists

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/finding-dedupe.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: FAIL because semantic/root-cause clustering does not exist.

**Step 3: Write minimal implementation**

Implement a deterministic dedupe helper that clusters on a narrow root-cause key built from:

- normalized path
- nearby line window
- normalized title/body intent
- optional security identifiers such as OWASP/CWE

Return:

- kept finding per cluster
- suppressed duplicates
- cluster sizes and titles for later budget/overflow summaries

Keep the algorithm transparent and testable. Do not add another LLM call for dedupe in this phase.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/finding-dedupe.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/finding-dedupe.ts src/review/review-pipeline.ts src/review/finding-fingerprint.ts tests/review/finding-dedupe.test.ts tests/integration/m006-s01-noise-reduction.test.ts
git commit -s -m "feat: dedupe review findings by root cause"
```

### Task 7: Reuse historical feedback and publication state as a suppressor

**Files:**
- Modify: `src/review/finding-reconciler.ts`
- Modify: `src/review/review-gotchas.ts`
- Modify: `src/storage/store.ts`
- Modify: `src/review/review-pipeline.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`
- Test: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Add integration tests for:

- previously published findings reappearing unchanged being marked as persisting rather than new
- patterns with strong false-positive / not-helpful history being suppressed before publication
- conflicting feedback history not suppressing a finding silently
- security findings still surfacing when there is only weak suppressor evidence

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because the pipeline does not yet combine prior fingerprints, gotchas, and feedback aggregates into a suppression decision.

**Step 3: Write minimal implementation**

Reuse existing storage and gotcha infrastructure before adding schema changes.

- Expand `src/review/finding-reconciler.ts` so it can provide historical state inputs useful to the pipeline, not just a final report.
- Reuse `src/review/review-gotchas.ts` effective confidence and path hints as suppressor signals.
- Add only the minimal `src/storage/store.ts` query helpers needed to fetch recent publication fingerprints or feedback summaries if the current API is insufficient.
- In `src/review/review-pipeline.ts`, suppress only when historical evidence is strong and non-conflicting.

Diagnostics must record why a finding was historically suppressed and what counter-evidence would keep it alive.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/finding-reconciler.ts src/review/review-gotchas.ts src/storage/store.ts src/review/review-pipeline.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: suppress repeated low-value findings from history"
```

## Phase 3: Dynamic Publication Budget And Overflow Reporting

### Task 8: Replace the static top-7 cap with a dynamic publication budget

**Files:**
- Create: `src/review/publication-budget.ts`
- Modify: `src/review/quality-filter.ts`
- Modify: `src/review/review-pipeline.ts`
- Test: `tests/review/publication-budget.test.ts`
- Test: `tests/review/quality-filter.test.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`

**Step 1: Write the failing test**

Cover:

- keeping fewer findings on noisy PRs when the extra findings are low utility duplicates
- keeping more than seven findings when there are clearly distinct high-severity root causes
- ranking by utility and cluster diversity rather than severity alone
- producing an overflow summary instead of silently dropping extra findings

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/publication-budget.test.ts tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: FAIL because `MAX_FINDINGS = 7` is still hard-coded and no overflow summary exists.

**Step 3: Write minimal implementation**

Implement a planner that computes a dynamic soft budget from:

- distinct root-cause cluster count
- severity mix
- verifier support
- utility score from the quality-signal stage

The planner should return:

- selected findings for publication
- overflow findings grouped by cluster/root cause
- a plain-language overflow summary for CLI and GitHub output

Keep a hard upper bound internally so pathological PRs still cannot flood output, but stop exposing the static `7` as the main product rule.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/publication-budget.test.ts tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/publication-budget.ts src/review/quality-filter.ts src/review/review-pipeline.ts tests/review/publication-budget.test.ts tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts
git commit -s -m "feat: add dynamic publication budgets for findings"
```

### Task 9: Surface budgeted findings and overflow summaries in CLI and GitHub publishing

**Files:**
- Modify: `src/cli/output-renderer.ts`
- Modify: `src/github/inline-publisher.ts`
- Modify: `src/github/publisher.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`

**Step 1: Write the failing test**

Add end-to-end expectations for:

- CLI output showing published findings plus an overflow summary line/group
- GitHub inline publisher only attempting comments for the selected budgeted findings
- summary comment metadata including overflow diagnostics rather than dropping them on the floor
- partial publication still reporting inline failures separately from budget trimming

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/integration/m006-s01-noise-reduction.test.ts`
Expected: FAIL because current renderers and publishers only understand a flat list of findings.

**Step 3: Write minimal implementation**

Update output layers to consume the budget plan produced by the pipeline.

- `src/cli/output-renderer.ts` should print kept findings first, then a short overflow section such as grouped suppressed root causes.
- `src/github/inline-publisher.ts` should publish only selected findings, not re-slice the full list independently.
- `src/github/publisher.ts` should include overflow diagnostics in the summary comment or metadata block.

Do not duplicate budget logic in renderers or publishers.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/integration/m006-s01-noise-reduction.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/cli/output-renderer.ts src/github/inline-publisher.ts src/github/publisher.ts tests/integration/m006-s01-noise-reduction.test.ts
git commit -s -m "feat: render overflow summaries for budgeted reviews"
```

## Phase 4: Calibration, Hardening, And Verification

### Task 10: Calibrate thresholds with repository feedback defaults and safety fallbacks

**Files:**
- Modify: `src/review/finding-quality-signals.ts`
- Modify: `src/review/quality-filter.ts`
- Modify: `src/review/review-gotchas.ts`
- Modify: `src/storage/store.ts` only if feedback aggregation helpers are still too coarse
- Test: `tests/review/finding-quality-signals.test.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`
- Test: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Cover:

- repo-specific feedback nudging thresholds for categories/languages with repeated false positives
- helpful feedback reducing over-suppression for categories that users routinely accept
- security categories keeping stricter publish behavior than maintainability categories even when both use the same confidence label
- fallback defaults remaining stable when no repository feedback exists

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/finding-quality-signals.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because threshold lookup is not yet feedback-aware.

**Step 3: Write minimal implementation**

Implement conservative calibration only.

- Use feedback labels already present in storage and gotchas as the first calibration source.
- Keep explicit floor/ceiling values so repo-specific tuning cannot make the system publish almost everything or suppress almost everything.
- Prefer severity/category floors over aggressive repo-specific suppression for security findings.

Do not add online learning or opaque statistical fitting in this phase.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/finding-quality-signals.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/finding-quality-signals.ts src/review/quality-filter.ts src/review/review-gotchas.ts src/storage/store.ts tests/review/finding-quality-signals.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: calibrate quality thresholds from repository feedback"
```

### Task 11: Freeze compatibility boundaries and verify no unintended schema drift

**Files:**
- Modify if required: `src/review/schema.ts`
- Modify if required: `src/review/review-engine.ts`
- Test: `tests/review/review-engine.test.ts`
- Test: `tests/integration/m006-s01-noise-reduction.test.ts`
- Test: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Add or tighten tests proving:

- provider-facing `ReviewResult` JSON is still accepted without verifier-only fields
- engine degradation behavior is unchanged for malformed provider output
- new pipeline-only diagnostics do not leak into provider schema validation unless explicitly intended

**Step 2: Run tests to verify they fail**

Run: `npm test -- tests/review/review-engine.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL only if a previous task accidentally widened or broke the engine/schema boundary.

**Step 3: Write minimal implementation**

Make only the smallest boundary fixes needed:

- keep `src/review/schema.ts` unchanged if possible
- update `src/review/review-engine.ts` exports only if internal helper types need to be re-exported for callers/tests
- move any accidental verifier-only schema fields back into pipeline diagnostics instead of provider contract types

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-engine.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/schema.ts src/review/review-engine.ts tests/review/review-engine.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "test: lock review engine compatibility after quality upgrade"
```

## Phase Verification Gates

Run these commands at the end of each phase before moving on.

### After Phase 1

Run:

```bash
npm test -- tests/review/reflection.test.ts tests/review/finding-quality-signals.test.ts tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts
npm run typecheck
```

Expected:

- verifier parsing and compatibility tests pass
- quality-signal tests pass
- noise-reduction integration still passes
- typecheck passes without widening provider contracts unexpectedly

### After Phase 2

Run:

```bash
npm test -- tests/review/reflection.test.ts tests/review/finding-quality-signals.test.ts tests/review/finding-dedupe.test.ts tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts
npm run typecheck
```

Expected:

- dedupe and suppressor tests pass
- security integration still preserves scanner-backed findings
- typecheck passes

### After Phase 3

Run:

```bash
npm test -- tests/review/publication-budget.test.ts tests/review/finding-dedupe.test.ts tests/review/quality-filter.test.ts tests/integration/m006-s01-noise-reduction.test.ts
npm run typecheck
```

Expected:

- dynamic budget selection and overflow rendering are covered
- publishers/renderers no longer apply their own hidden cap logic
- typecheck passes

### After Phase 4 / Final Verification

Run:

```bash
npm test -- tests/review/reflection.test.ts tests/review/finding-quality-signals.test.ts tests/review/finding-dedupe.test.ts tests/review/publication-budget.test.ts tests/review/quality-filter.test.ts tests/review/review-engine.test.ts tests/integration/m006-s01-noise-reduction.test.ts tests/integration/m006-s02-indexing-security.test.ts
npm run typecheck
npm test
```

Expected:

- all targeted review-quality tests pass
- full suite passes
- no schema drift or publication regression is introduced

## Rollout Notes

- Ship the verifier stage first with diagnostics enabled and the old cap/filter behavior still available as a fallback.
- Enable dynamic budget selection only after semantic dedupe and historical suppression are in place; otherwise it will just choose a different seven noisy comments.
- Keep scanner-backed security findings on an explicit bypass path through verifier, suppression, and budget logic unless a later task adds strong evidence to do otherwise.
- Prefer visible overflow summaries over invisible drops during the whole rollout.

## Out Of Scope For This Bundle

- Multi-pass majority voting or specialist-agent generation changes in the main review engine
- Provider-specific structured-output refactors beyond what current schema tests already enforce
- New external persistence systems or embeddings for semantic dedupe
- Rewriting `src/review/review-engine.ts` around a new provider contract

Plan complete and saved to `docs/plans/2026-04-08-noise-reduction-quality-upgrades.md`.
