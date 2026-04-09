# Prompt Engineering Upgrades Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Upgrade OpenReview's prompt-engineering bundle from a single prompt-template flow into a layered, provider-aware review stack with one canonical output contract, explicit rule precedence, deterministic budget selection, and a stronger local validation/filter stage.

**Architecture:** Keep the current review flow centered in `src/review/review-engine.ts`, `src/review/prompt.ts`, and the existing provider adapters, but move prompt and schema responsibilities behind small dedicated helpers instead of continuing to grow one large prompt file. The canonical review result contract should live in one source-of-truth module, compile into provider-native structured-output formats when available, fall back to a compact prompt contract when not, and always be validated locally before findings move deeper into the review pipeline.

**Tech Stack:** TypeScript ESM, Zod, Vitest, existing multi-provider review adapters, existing review pipeline and quality filter.

---

## Codebase Assessment

This area is **transitional but disciplined**.

- The review request, prompt, schema, engine, provider, and pipeline layers are already separated.
- The current implementation is still prompt-centric: `src/review/prompt.ts` owns both the instruction stack and the prompt-side schema contract, while each provider parses its own output path.
- There is already a post-generation filter layer in `src/review/quality-filter.ts` and `src/review/review-pipeline.ts`, so the right move is to strengthen and reuse that layer instead of adding a second unrelated validator system.
- Existing tests are good enough to support incremental delivery if the work is split into small, contract-first steps.

## Current Implementation Baseline

Read these files before implementing any task:

- `src/review/prompt.ts`
- `src/review/review-engine.ts`
- `src/review/schema.ts`
- `src/review/contracts.ts`
- `src/review/repo-rules.ts`
- `src/review/review-memory-retrieval.ts`
- `src/review/quality-filter.ts`
- `src/review/review-pipeline.ts`
- `src/review/provider-factory.ts`
- `src/review/openai-compatible-provider.ts`
- `src/review/openrouter-provider.ts`
- `src/review/anthropic-provider.ts`
- `src/review/gemini-provider.ts`
- `src/github/review-request.ts`
- `src/cli/local-review-request.ts`

Use these existing tests as anchors:

- `tests/review/review-engine.test.ts`
- `tests/review/provider-factory.test.ts`
- `tests/review/openrouter-provider.test.ts`
- `tests/review/anthropic-provider.test.ts`
- `tests/review/review-memory-retrieval.test.ts`
- `tests/review/quality-filter.test.ts`
- `tests/cli/local-review-request.test.ts`
- `tests/integration/m005-s03-review-contract-wave.test.ts`
- `tests/integration/m006-s02-indexing-security.test.ts`

## Design Constraints For This Upgrade

- Keep the canonical review result shape stable for downstream code unless a test proves a new field is required.
- Do not keep prompt-format rules duplicated across `prompt.ts`, `schema.ts`, and providers.
- Do not make negative instructions the main safety mechanism anymore.
- Keep all provider-native structure support behind small compile helpers; no provider should hand-roll its own schema representation.
- Preserve a compact fallback path for providers that only support plain text / JSON prompting.
- Make budget selection deterministic. Do not keep the current "drop index first, memory second" approach.
- Keep static repo rules, learned review preferences, and session/task context separate until the final prompt assembly step.
- Reuse the existing quality-filter and pipeline stage for verifier logic instead of creating a parallel post-processing system.

## Proposed File-Level Changes

### New modules likely needed

- Create: `src/review/output-contract.ts`
  Purpose: one canonical review-result schema source of truth plus compilers for prompt contract text and provider-native structured-output formats.
- Create: `src/review/prompt-rules.ts`
  Purpose: normalize static repo rules, learned preferences, and session/task context into explicit-precedence prompt rule packets.
- Create: `src/review/prompt-budget.ts`
  Purpose: deterministic mandatory/optional bucket selection, per-bucket caps, and compact profile rendering.
- Create: `tests/review/output-contract.test.ts`
- Create: `tests/review/prompt-rules.test.ts`
- Create: `tests/review/prompt-budget.test.ts`
- Create: `tests/review/gemini-provider.test.ts`
- Create: `tests/review/prompt.test.ts`

### Existing modules to extend

- Modify: `src/review/contracts.ts`
  Add the minimal prompt-context and structured-output types needed by tests.
- Modify: `src/review/schema.ts`
  Import the canonical result schema from `src/review/output-contract.ts` instead of redefining it locally.
- Modify: `src/review/prompt.ts`
  Replace the current instruction-sandwich renderer with layered prompt assembly using rule packets and bucketed context sections.
- Modify: `src/review/review-engine.ts`
  Thread the canonical contract compiler into prompt creation and local validation diagnostics.
- Modify: `src/review/openai-compatible-provider.ts`
  Add `response_format.json_schema` support for providers that accept it and a deterministic fallback when they do not.
- Modify: `src/review/openrouter-provider.ts`
  Reuse the new fallback prompt contract path and preserve current behavior for models without native structure support.
- Modify: `src/review/anthropic-provider.ts`
  Use forced tool input schema instead of free-text JSON when Anthropic structured mode is enabled.
- Modify: `src/review/gemini-provider.ts`
  Add `responseSchema` and property ordering support using the canonical contract compiler.
- Modify: `src/review/provider-factory.ts`
  Thread any structured-output capability flags only if tests require central configuration.
- Modify: `src/review/repo-rules.ts`
  Parse and bound repo rules into reusable prompt-rule inputs instead of returning only raw truncated markdown.
- Modify: `src/review/review-memory-retrieval.ts`
  Replace prompt-facing `[IGNORE]/[ENFORCE]` style gotcha assumptions with ranked learned-rule selection metadata.
- Modify: `src/review/quality-filter.ts`
  Expand the verifier/filter stage beyond blocklist-only noise filtering.
- Modify: `src/review/review-pipeline.ts`
  Record richer filter diagnostics and run the stronger validator/filter stage in one place.
- Modify: `src/github/review-request.ts`
  Attach repo rules and explicit task-context inputs to the review request.
- Modify: `src/cli/local-review-request.ts`
  Mirror hosted prompt-context assembly for local reviews.

## Rollout Strategy

Use four phases with verification gates after each phase.

1. Phase 1: canonical output contract.
2. Phase 2: provider-native structured outputs plus fallback.
3. Phase 3: layered rule/context assembly and budgeted prompt rendering.
4. Phase 4: stronger local validator/filter integration.

Each phase should keep the previous behavior available as an explicit fallback until the new tests pass.

## Phase 1: Canonical Output Contract

### Task 1: Centralize the review output contract into one source-of-truth module

**Files:**
- Create: `src/review/output-contract.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/schema.ts`
- Test: `tests/review/output-contract.test.ts`
- Test: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Add contract tests for:

- exporting one canonical Zod review-result schema
- rendering a compact prompt contract string from that schema
- compiling an OpenAI JSON Schema payload from that schema
- compiling an Anthropic tool input schema from that schema
- compiling a Gemini response schema from that schema
- keeping current required fields (`summary`, `findings`, `outcome`) intact

Add one integration assertion that `REVIEW_OUTPUT_CONTRACT` still exposes the security fields already covered by `tests/integration/m006-s02-indexing-security.test.ts`.

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/output-contract.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because `src/review/output-contract.ts` does not exist and `schema.ts` still owns the review-result schema.

**Step 3: Write minimal implementation**

Move the canonical review-result definition into `src/review/output-contract.ts` and export:

- the canonical Zod schema
- the canonical TypeScript-facing contract string used in prompts
- provider compiler helpers for OpenAI, Anthropic, and Gemini

Keep `parseReviewResult()` in `src/review/schema.ts`, but make it depend on the shared schema instead of redefining the shape locally.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/output-contract.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/output-contract.ts src/review/contracts.ts src/review/schema.ts tests/review/output-contract.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: centralize review output contract"
```

### Task 2: Rewire prompt and engine code to consume the canonical contract

**Files:**
- Modify: `src/review/prompt.ts`
- Modify: `src/review/review-engine.ts`
- Modify: `src/review/contracts.ts`
- Test: `tests/review/review-engine.test.ts`
- Test: `tests/integration/m005-s03-review-contract-wave.test.ts`

**Step 1: Write the failing test**

Extend tests to cover:

- `buildReviewPrompt()` taking its response contract text from the shared contract module
- `createReviewEngine()` passing the canonical structured-output metadata through to providers
- preserving the current degraded-result behavior when provider output is malformed

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-engine.test.ts tests/integration/m005-s03-review-contract-wave.test.ts`
Expected: FAIL because prompt and engine code still read the old inline contract path.

**Step 3: Write minimal implementation**

Update `ReviewPrompt` and `buildReviewPrompt()` so the prompt carries:

- the compact fallback prompt contract text
- provider-structured metadata compiled from the canonical schema

Keep the prompt return type small and serializable so existing providers can consume it without transport changes.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/review-engine.test.ts tests/integration/m005-s03-review-contract-wave.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/prompt.ts src/review/review-engine.ts src/review/contracts.ts tests/review/review-engine.test.ts tests/integration/m005-s03-review-contract-wave.test.ts
git commit -s -m "refactor: share review contract across prompt and engine"
```

## Phase 2: Provider-Native Structured Outputs Plus Fallback

### Task 3: Add OpenAI-compatible structured output support with deterministic fallback

**Files:**
- Modify: `src/review/openai-compatible-provider.ts`
- Modify: `src/review/openrouter-provider.ts`
- Modify: `src/review/provider-factory.ts`
- Test: `tests/review/provider-factory.test.ts`
- Test: `tests/review/openrouter-provider.test.ts`

**Step 1: Write the failing test**

Cover:

- OpenAI-compatible providers sending `response_format: { type: 'json_schema', json_schema: ... }` when the selected provider is known to support it
- fallback to the compact prompt contract path when structured output is unavailable or disabled
- OpenRouter keeping the existing normalized result path while reusing the shared fallback contract renderer

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/provider-factory.test.ts tests/review/openrouter-provider.test.ts`
Expected: FAIL because the OpenAI-compatible and OpenRouter providers do not send canonical structured-output payloads yet.

**Step 3: Write minimal implementation**

Implement a narrow capability branch in `src/review/openai-compatible-provider.ts`:

- use provider-native JSON Schema when explicitly supported
- otherwise keep the current message-based fallback path

Do not fork the parsing path. Both branches must still round-trip through local `parseReviewResult()`.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/provider-factory.test.ts tests/review/openrouter-provider.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/openai-compatible-provider.ts src/review/openrouter-provider.ts src/review/provider-factory.ts tests/review/provider-factory.test.ts tests/review/openrouter-provider.test.ts
git commit -s -m "feat: add structured outputs for openai-compatible providers"
```

### Task 4: Add Anthropic tool-use and Gemini response-schema support from the same contract compiler

**Files:**
- Modify: `src/review/anthropic-provider.ts`
- Modify: `src/review/gemini-provider.ts`
- Test: `tests/review/anthropic-provider.test.ts`
- Test: `tests/review/gemini-provider.test.ts`

**Step 1: Write the failing test**

Cover:

- Anthropic requests using a forced tool definition compiled from the canonical review contract
- Gemini requests sending `responseMimeType: 'application/json'` plus the canonical `responseSchema`
- both providers still degrading to the current stable neutral result when malformed output slips through

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/anthropic-provider.test.ts tests/review/gemini-provider.test.ts`
Expected: FAIL because Anthropic still uses free-text JSON prompting and no Gemini provider test exists yet.

**Step 3: Write minimal implementation**

Update the Anthropic and Gemini adapters to consume the provider-native schema compiler outputs generated in Phase 1. Keep the request body changes local to each adapter; do not add provider-specific conditionals to `prompt.ts`.

For Anthropic, force one tool choice. For Gemini, send the schema and property ordering from the shared compiler.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/anthropic-provider.test.ts tests/review/gemini-provider.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/anthropic-provider.ts src/review/gemini-provider.ts tests/review/anthropic-provider.test.ts tests/review/gemini-provider.test.ts
git commit -s -m "feat: add native structured output support for anthropic and gemini"
```

## Phase 3: Layered Rule And Context Assembly

### Task 5: Add explicit prompt-rule packets for static repo rules, learned preferences, and session/task context

**Files:**
- Create: `src/review/prompt-rules.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/schema.ts`
- Modify: `src/review/repo-rules.ts`
- Modify: `src/review/review-memory-retrieval.ts`
- Modify: `src/github/review-request.ts`
- Modify: `src/cli/local-review-request.ts`
- Test: `tests/review/prompt-rules.test.ts`
- Test: `tests/review/review-memory-retrieval.test.ts`
- Test: `tests/cli/local-review-request.test.ts`

**Step 1: Write the failing test**

Cover:

- static repo rules from `.openreview/rules.md` loading as a separate prompt-rule bucket
- learned rules from gotcha retrieval being ranked by path/task relevance instead of rendered directly as `[SUPPRESS]` / `[CAUTION]` lines
- session/task context being kept separate from long-lived repo rules
- explicit precedence ordering: static repo rules before session/task context, session/task context before learned preferences when conflicts exist
- local request building and GitHub request building carrying the new prompt-rule inputs forward

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/prompt-rules.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts`
Expected: FAIL because prompt-rule normalization and explicit precedence do not exist yet.

**Step 3: Write minimal implementation**

Implement a small prompt-rule normalization layer that turns existing data sources into three explicit buckets:

- static repo rules from `reviewPolicy.instructions` plus `.openreview/rules.md`
- session/task context from `interactionIntent`, path scope, and PR-specific feedback
- learned preferences from ranked gotcha entries

Do not collapse everything into one string before prompt assembly. Preserve source and precedence metadata until `buildReviewPrompt()` renders the final prompt.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/prompt-rules.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/prompt-rules.ts src/review/contracts.ts src/review/schema.ts src/review/repo-rules.ts src/review/review-memory-retrieval.ts src/github/review-request.ts src/cli/local-review-request.ts tests/review/prompt-rules.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts
git commit -s -m "feat: add explicit prompt rule routing and precedence"
```

### Task 6: Replace the instruction sandwich with layered prompt assembly and deterministic budget buckets

**Files:**
- Create: `src/review/prompt-budget.ts`
- Modify: `src/review/prompt.ts`
- Modify: `src/review/contracts.ts`
- Test: `tests/review/prompt-budget.test.ts`
- Test: `tests/review/prompt.test.ts`
- Test: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Cover:

- prompt sections rendering in this fixed order: mission layer, review rubric, scoped context package, strict output contract, final response reminder
- mandatory buckets always surviving budget pressure: mission, rubric, changed-path list, diff, output contract
- optional buckets being selected deterministically by bucket caps and priority instead of dropping raw sections in hard-coded order
- large memory/codebase/rule inputs being compacted into profiles instead of dumped verbatim
- precision-mode prompt variants preferring fewer higher-evidence findings instead of stronger negative wording

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/prompt-budget.test.ts tests/review/prompt.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because the current prompt builder still uses a monolithic instruction sandwich and naive section dropping.

**Step 3: Write minimal implementation**

Split `buildReviewPrompt()` into small helpers for:

- mission and review-rubric rendering
- path/rule-based scoped context packaging
- compact profile rendering for repo rules, repo memory, and codebase context
- deterministic budget selection with mandatory and optional buckets

Keep the final prompt output format stable for callers: `system`, `user`, and structured-output metadata only.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/prompt-budget.test.ts tests/review/prompt.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/prompt-budget.ts src/review/prompt.ts src/review/contracts.ts tests/review/prompt-budget.test.ts tests/review/prompt.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: add layered prompt assembly and deterministic prompt budgets"
```

## Phase 4: Stronger Local Validation And Filtering

### Task 7: Expand the post-generation validator/filter stage beyond blocklist-only noise rules

**Files:**
- Modify: `src/review/quality-filter.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `src/review/review-engine.ts`
- Modify: `src/review/contracts.ts`
- Test: `tests/review/quality-filter.test.ts`
- Test: `tests/review/review-engine.test.ts`

**Step 1: Write the failing test**

Cover:

- evidence-required filtering for non-critical LLM findings that do not cite concrete changed-code support
- novelty gating that suppresses repeat-style learned false positives when they conflict with matched learned rules
- precision mode keeping fewer stronger findings instead of relying on more negative prompt wording
- richer filter diagnostics that explain why findings were dropped

Keep the existing confidence, noise, severity, and cap behavior covered. Extend it rather than replacing it.

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/quality-filter.test.ts tests/review/review-engine.test.ts`
Expected: FAIL because the current filter only does severity/confidence/noise/cap checks.

**Step 3: Write minimal implementation**

Add deterministic verifier logic inside the existing filter/pipeline path. The first pass should remain local and cheap:

- evidence presence or concrete-trigger enforcement
- learned-rule conflict suppression
- precision-mode caps and thresholds
- detailed filter breakdown diagnostics

Do not add an extra LLM judge in this phase. Keep this bundle prompt-engineering and deterministic.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/quality-filter.test.ts tests/review/review-engine.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/quality-filter.ts src/review/review-pipeline.ts src/review/review-engine.ts src/review/contracts.ts tests/review/quality-filter.test.ts tests/review/review-engine.test.ts
git commit -s -m "feat: strengthen local review output validation"
```

## Final Verification

Run the targeted checks first:

1. `npm test -- tests/review/output-contract.test.ts tests/review/review-engine.test.ts tests/review/provider-factory.test.ts tests/review/openrouter-provider.test.ts tests/review/anthropic-provider.test.ts tests/review/gemini-provider.test.ts tests/review/prompt-rules.test.ts tests/review/prompt-budget.test.ts tests/review/prompt.test.ts tests/review/quality-filter.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts tests/integration/m005-s03-review-contract-wave.test.ts tests/integration/m006-s02-indexing-security.test.ts`
2. `npm run typecheck`
3. `npm run lint`

Then run one broad pass before merging:

1. `npm test`

Expected outcome:

- provider tests confirm native structured-output payloads where supported
- prompt tests confirm layered assembly and deterministic budget behavior
- engine and pipeline tests confirm local validation still degrades safely
- integration tests confirm security-mode and prompt-contract behavior remain intact

## Notes For The Implementer

- Keep provider-native schema compilation centralized. If you see JSON Schema construction repeated in more than one provider file, stop and pull it back into `src/review/output-contract.ts`.
- Prefer adding small prompt helper functions over growing `buildReviewPrompt()` further.
- Do not migrate every possible provider to structured outputs in one shot unless there is a direct test for it. OpenAI-compatible, Anthropic, and Gemini are the required first-class targets for this bundle.
- Keep the fallback prompt contract compact. Do not embed raw JSON Schema into the prompt for fallback providers.
- Reuse existing tests and fixtures wherever possible; add new tests only where there is no clean current anchor.

Plan complete and saved to `docs/plans/2026-04-08-prompt-engineering-upgrades.md`. Two execution options:

**1. Subagent-Driven (this session)** - I dispatch fresh subagent per task, review between tasks, fast iteration

**2. Parallel Session (separate)** - Open new session with executing-plans, batch execution with checkpoints

Which approach?
