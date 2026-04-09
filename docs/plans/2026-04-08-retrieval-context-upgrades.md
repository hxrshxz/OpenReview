# Retrieval & Context Upgrades Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Upgrade OpenReview's retrieval and context bundle with hybrid repo-memory retrieval, more precise impact slicing, stronger file ordering and exclusion logic, and relevance-ranked gotcha retrieval without destabilizing the current review pipeline.

**Architecture:** Keep the current request-building flow centered in `src/github/review-request.ts` and `src/cli/local-review-request.ts`, and evolve the existing small modules instead of replacing them with a new retrieval subsystem. Add new retrieval signals and richer context assembly behind narrow helpers, preserve current behavior as the default fallback in each phase, and only widen prompt payloads after ranking and caps are in place.

**Tech Stack:** TypeScript ESM, Vitest, better-sqlite3, web-tree-sitter, Octokit-based GitHub client, existing SQLite-backed review state store.

---

## Codebase Assessment

This area is **transitional but disciplined**.

- Retrieval and context code is already split into small modules with direct tests.
- Existing behavior is deliberately simple: BM25 + path proximity in `src/review/review-memory-retrieval.ts`, threshold-only gotchas in `src/review/review-gotchas.ts`, tree-sitter scope expansion in `src/shared/context-expander.ts`, and tree-based codebase context in `src/indexing/index-retrieval.ts`.
- The right approach is incremental extension, not a cross-cutting rewrite.

## Current Implementation Baseline

These files define the current bundle and should be read before implementing any task:

- `src/review/review-memory-retrieval.ts`
- `src/review/review-memory.ts`
- `src/review/review-gotchas.ts`
- `src/shared/context-expander.ts`
- `src/shared/file-filters.ts`
- `src/indexing/index-retrieval.ts`
- `src/indexing/tree-builder.ts`
- `src/github/review-request.ts`
- `src/cli/local-review-request.ts`
- `src/review/contracts.ts`
- `src/review/prompt.ts`
- `src/storage/schema.ts`
- `src/storage/store.ts`

These existing tests are the best anchors for new coverage:

- `tests/review/review-memory-retrieval.test.ts`
- `tests/cli/local-review-request.test.ts`
- `tests/integration/m004-s02-memory-usefulness.test.ts`
- `tests/integration/m006-s02-indexing-security.test.ts`

## Design Constraints For This Upgrade

- Keep each phase deployable on its own.
- Preserve current BM25-only, threshold-only, and existing ordering behavior as explicit fallbacks until the replacement path is proven.
- Avoid adding a heavyweight graph database or external service dependency in the first pass.
- Keep prompt growth bounded; every new context source needs caps, ranking, and diagnostics.
- Prefer deriving signals from artifacts the codebase already has access to: diff text, changed paths, file contents, repo tree, SQLite state, Git history for local mode, and GitHub compare/file metadata for hosted mode when cheap.

## Proposed File-Level Changes

### New modules likely needed

- Create: `src/review/review-memory-embeddings.ts`
  Purpose: embedding provider interface, vector scoring, caching format, and fusion helpers.
- Create: `src/review/review-memory-reranking.ts`
  Purpose: deterministic reranking over fused repo-memory candidates.
- Create: `src/shared/diff-hunks.ts`
  Purpose: shared unified-diff parser that returns per-file changed line ranges for slicing and ordering.
- Create: `src/shared/impact-slicing.ts`
  Purpose: changed-lines-only caller/callee extraction, nearby type-definition lookup, and one-hop impact context assembly.
- Create: `src/shared/file-ordering.ts`
  Purpose: file ordering scores from import relationships, co-change history, and positional-bias mitigation.
- Create: `src/shared/exclusion-policy.ts`
  Purpose: combined exclusion decision engine using hardcoded rules, `.gitattributes`, content heuristics, and optional cheap triage.
- Create: `tests/shared/diff-hunks.test.ts`
- Create: `tests/shared/impact-slicing.test.ts`
- Create: `tests/shared/file-ordering.test.ts`
- Create: `tests/shared/exclusion-policy.test.ts`
- Create: `tests/review/review-gotchas.test.ts`

### Existing modules to extend

- Modify: `src/review/review-memory-retrieval.ts`
  Add hybrid candidate generation, RRF fusion, reranking, diagnostics, and safe fallback to current BM25 path.
- Modify: `src/review/review-memory.ts`
  Add stable source IDs or normalized text payloads needed for embeddings/reranking without changing prompt shape yet.
- Modify: `src/review/review-gotchas.ts`
  Replace pure confidence threshold filtering with relevance-aware ranking and capped selection.
- Modify: `src/shared/context-expander.ts`
  Keep current function-boundary expansion, but make it reusable from impact slicing and allow narrower changed-lines-first behavior.
- Modify: `src/shared/file-filters.ts`
  Keep current helpers as compatibility wrappers over the new exclusion policy.
- Modify: `src/indexing/index-retrieval.ts`
  Incorporate impact-slice nodes and better ranking/order diagnostics instead of direct tree walk order only.
- Modify: `src/indexing/tree-builder.ts`
  Reuse richer exclusion policy for index construction and optionally annotate nodes with import/type metadata if needed.
- Modify: `src/github/review-request.ts`
  Thread new exclusion, ordering, impact-slice, memory, and gotcha ranking outputs into hosted requests.
- Modify: `src/cli/local-review-request.ts`
  Mirror the hosted request behavior using local diff and local git metadata where available.
- Modify: `src/review/contracts.ts`
  Extend retrieval diagnostics and codebase-context types only as required by tests and prompt needs.
- Modify: `src/review/prompt.ts`
  Render new diagnostics and impact context compactly; avoid dumping raw slices without ordering and caps.
- Modify: `src/storage/schema.ts`
  Add any new SQLite tables/columns for embeddings, co-change summaries, or gotcha ranking metadata.
- Modify: `src/storage/store.ts`
  Add read/write helpers for new retrieval metadata and bounded history lookups.

## Rollout Strategy

Use a four-phase rollout with verification gates between phases.

1. Phase 1: shared parsing and exclusion foundations.
2. Phase 2: hybrid repo-memory retrieval and gotcha ranking.
3. Phase 3: impact slicing and codebase context ordering.
4. Phase 4: prompt integration, diagnostics cleanup, and rollout hardening.

Each phase should land behind deterministic fallbacks so regressions degrade to current behavior rather than failing request construction.

## Phase 1: Shared Parsing And Exclusion Foundations

### Task 1: Add a shared diff hunk parser

**Files:**
- Create: `src/shared/diff-hunks.ts`
- Test: `tests/shared/diff-hunks.test.ts`
- Inspect for reuse: `src/shared/diff-formatter.ts`, `src/security/secret-scanner.ts`, `src/shared/context-expander.ts`

**Step 1: Write the failing test**

Add tests for:

- extracting file paths and changed line ranges from multi-file diffs
- handling rename-only and binary sections without false ranges
- preserving exact destination-side paths (`b/...`)

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/shared/diff-hunks.test.ts`
Expected: FAIL because `src/shared/diff-hunks.ts` does not exist yet.

**Step 3: Write minimal implementation**

Implement a small parser that returns:

- file path
- binary / rename-only flags
- changed line ranges for added/modified lines
- original hunk header metadata needed later by slicing/order logic

Keep it independent from prompt formatting.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/shared/diff-hunks.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/shared/diff-hunks.test.ts src/shared/diff-hunks.ts
git commit -s -m "test: add shared diff hunk parser"
```

### Task 2: Replace hardcoded exclusion-only flow with a reusable exclusion policy

**Files:**
- Create: `src/shared/exclusion-policy.ts`
- Modify: `src/shared/file-filters.ts`
- Modify: `src/github/review-request.ts`
- Modify: `src/cli/local-review-request.ts`
- Modify: `src/indexing/tree-builder.ts`
- Test: `tests/shared/exclusion-policy.test.ts`
- Test: `tests/cli/local-review-request.test.ts`

**Step 1: Write the failing test**

Cover:

- existing excluded patterns still exclude current lock/media/generated files
- expanded patterns for common vendored/generated artifacts
- `.gitattributes`-style `linguist-generated` / `linguist-vendored` inputs map to exclusion decisions
- content heuristics detect likely binary/minified/generated files even when path patterns miss
- local review request still excludes scoped files and diff sections consistently

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/shared/exclusion-policy.test.ts tests/cli/local-review-request.test.ts`
Expected: FAIL because the new policy module and behavior are not implemented.

**Step 3: Write minimal implementation**

Implement one exclusion decision function that accepts:

- file path
- optional file content snippet
- optional `.gitattributes` metadata
- optional file size / binary hint

Return a structured decision:

- `include` boolean
- `reason` string enum
- `confidence` or `cheapTriage` hint for diagnostics

Use `src/shared/file-filters.ts` as a thin wrapper so callers can migrate incrementally.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/shared/exclusion-policy.test.ts tests/cli/local-review-request.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/shared/exclusion-policy.test.ts tests/cli/local-review-request.test.ts src/shared/exclusion-policy.ts src/shared/file-filters.ts src/github/review-request.ts src/cli/local-review-request.ts src/indexing/tree-builder.ts
git commit -s -m "feat: unify retrieval exclusion policy"
```

### Task 3: Add storage hooks for cheap retrieval metadata

**Files:**
- Modify: `src/storage/schema.ts`
- Modify: `src/storage/store.ts`
- Modify: `src/storage/sqlite.ts` if new exports are needed
- Test: extend `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Add storage tests around whichever minimal metadata is required first:

- repository-level embedding cache table, or
- file/co-change summary table, or
- persisted `.gitattributes` / exclusion diagnostics if needed.

Do not add every future table up front. Add only what later phases need immediately.

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL on missing schema/store behavior.

**Step 3: Write minimal implementation**

Add schema migrations with `ensureColumn` or `CREATE TABLE IF NOT EXISTS`, plus store methods with small, direct queries.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/schema.ts src/storage/store.ts src/storage/sqlite.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: add retrieval metadata storage hooks"
```

## Phase 2: Hybrid Repo-Memory Retrieval And Gotcha Ranking

### Task 4: Introduce embedding support for repo-memory sources

**Files:**
- Create: `src/review/review-memory-embeddings.ts`
- Modify: `src/review/review-memory.ts`
- Modify: `src/storage/schema.ts`
- Modify: `src/storage/store.ts`
- Test: extend `tests/review/review-memory-retrieval.test.ts`
- Test: extend `tests/integration/m004-s02-memory-usefulness.test.ts`

**Step 1: Write the failing test**

Cover:

- embeddings are computed or loaded deterministically for memory sources
- retrieval still works when embeddings are absent or stale
- stale head SHA continues to degrade gracefully instead of erroring

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: FAIL because embedding-backed candidate generation is missing.

**Step 3: Write minimal implementation**

Add a narrow abstraction only:

- source text normalization for embeddings
- pluggable embedding scorer interface
- optional cache keyed by repository + head SHA + source path

Do not bind to a specific remote embedding provider yet. Start with an interface and deterministic test doubles.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/review-memory-embeddings.ts src/review/review-memory.ts src/storage/schema.ts src/storage/store.ts tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts
git commit -s -m "feat: add repo memory embedding support"
```

### Task 5: Upgrade memory retrieval from BM25-only to hybrid fusion + reranking

**Files:**
- Create: `src/review/review-memory-reranking.ts`
- Modify: `src/review/review-memory-retrieval.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/prompt.ts`
- Test: `tests/review/review-memory-retrieval.test.ts`
- Test: `tests/integration/m004-s02-memory-usefulness.test.ts`

**Step 1: Write the failing test**

Add cases for:

- BM25 and embedding results disagree, but fused retrieval picks the truly relevant source
- RRF keeps BM25-only hits when embeddings miss
- reranking caps selected sources and improves order, not just candidate pool
- diagnostics expose which signals contributed (`bm25`, `embedding`, `rrf`, `rerank`, fallback)

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: FAIL because selection is still BM25 + path proximity only.

**Step 3: Write minimal implementation**

Evolve `selectReviewMemoryContext` in layers:

1. build lexical candidates from current BM25 path
2. build semantic candidates from embeddings
3. fuse with reciprocal rank fusion
4. rerank the top fused set using deterministic features already in hand: query term overlap, path proximity, title/excerpt matches, stale penalty
5. fall back to current BM25 ordering if any later stage has insufficient data

Keep `MAX_SELECTED_SOURCES` small.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/review-memory-reranking.ts src/review/review-memory-retrieval.ts src/review/contracts.ts src/review/prompt.ts tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts
git commit -s -m "feat: add hybrid repo memory retrieval"
```

### Task 6: Upgrade gotcha retrieval from threshold-only to relevance-ranked

**Files:**
- Modify: `src/review/review-gotchas.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/github/review-request.ts`
- Modify: `src/cli/local-review-request.ts` if local gotcha loading is added later
- Create: `tests/review/review-gotchas.test.ts`

**Step 1: Write the failing test**

Cover:

- low-confidence but highly path-relevant gotchas can outrank generic higher-confidence entries
- unrelated gotchas are dropped even if above confidence floor
- final gotcha list is capped and stable
- confidence still acts as a guardrail, not the sole ranking signal

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-gotchas.test.ts`
Expected: FAIL because current code only filters by `MIN_CONFIDENCE`.

**Step 3: Write minimal implementation**

Change `buildGotchaContext` to accept retrieval input, likely:

- changed file paths
- truncated diff or extracted diff tokens

Score gotchas with a simple weighted model:

- effective confidence
- file pattern/path match
- title/description token overlap with diff/files
- recency tie-breaker

Keep current directive mapping unchanged.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/review/review-gotchas.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/review-gotchas.ts src/review/contracts.ts src/github/review-request.ts tests/review/review-gotchas.test.ts
git commit -s -m "feat: rank gotchas by review relevance"
```

## Phase 3: Impact Slicing And Better File Ordering

### Task 7: Build ODSC-style changed-lines-only impact slicing

**Files:**
- Create: `src/shared/impact-slicing.ts`
- Modify: `src/shared/context-expander.ts`
- Modify: `src/shared/diff-hunks.ts`
- Modify: `src/github/app-client.ts` if extra content-fetch helpers are needed
- Test: `tests/shared/impact-slicing.test.ts`

**Step 1: Write the failing test**

Add cases for:

- extracting only callers/callees touching changed lines, not whole-file neighbors
- finding nearby type definitions / interface / class / alias declarations
- one-hop expansion only, with no recursive graph walk
- graceful fallback when tree-sitter parser is unavailable

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/shared/impact-slicing.test.ts`
Expected: FAIL because slicing module does not exist yet.

**Step 3: Write minimal implementation**

Use the new diff-hunk parser plus existing tree-sitter loader to:

- anchor slices on changed lines
- resolve enclosing symbol for each changed region
- extract local caller/callee references for those symbols
- capture immediate type definitions referenced in the slice
- return a compact structure suitable for prompt rendering and ranking

Do not attempt a full project-wide call graph in this step.

**Step 4: Run test to verify it passes**

Run: `npm test -- tests/shared/impact-slicing.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/shared/impact-slicing.ts src/shared/context-expander.ts src/shared/diff-hunks.ts src/github/app-client.ts tests/shared/impact-slicing.test.ts
git commit -s -m "feat: add changed-line impact slicing"
```

### Task 8: Improve codebase context ordering

**Files:**
- Create: `src/shared/file-ordering.ts`
- Modify: `src/indexing/index-retrieval.ts`
- Modify: `src/indexing/tree-builder.ts`
- Modify: `src/storage/schema.ts`
- Modify: `src/storage/store.ts`
- Test: `tests/shared/file-ordering.test.ts`
- Test: extend `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Cover ordering behavior for:

- import-neighbor files outranking arbitrary siblings
- co-change history lifting files that repeatedly change with the current path set
- positional bias mitigation preventing first-directory-walk order from dominating
- unchanged direct matches still staying above weak indirect neighbors

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/shared/file-ordering.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because index retrieval currently returns tree-walk order only.

**Step 3: Write minimal implementation**

Implement a ranking function that combines:

- direct changed-path match
- parent/child relationship
- import graph proximity where cheaply derivable
- co-change score from stored history or local git history snapshots
- anti-position bias normalization so traversal order is only a tie-breaker

Then use it inside `retrieveRelevantContext` after candidate collection.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/shared/file-ordering.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/shared/file-ordering.ts src/indexing/index-retrieval.ts src/indexing/tree-builder.ts src/storage/schema.ts src/storage/store.ts tests/shared/file-ordering.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: improve codebase context ordering"
```

### Task 9: Feed impact slices into hosted and local request building

**Files:**
- Modify: `src/github/review-request.ts`
- Modify: `src/cli/local-review-request.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/prompt.ts`
- Test: `tests/cli/local-review-request.test.ts`
- Test: add focused hosted request tests next to `tests/integration/m004-s02-memory-usefulness.test.ts` or a new request-specific test file

**Step 1: Write the failing test**

Cover:

- request builders attach impact context only for reviewable files
- prompt rendering stays compact and ordered
- missing file contents or parser failures degrade to prior codebase-context behavior

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/cli/local-review-request.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: FAIL because request objects do not include impact-slice context yet.

**Step 3: Write minimal implementation**

Thread file contents and diff hunk metadata into the request builders, build impact slices, and add a compact prompt section with strict caps.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/cli/local-review-request.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/github/review-request.ts src/cli/local-review-request.ts src/review/contracts.ts src/review/prompt.ts tests/cli/local-review-request.test.ts tests/integration/m004-s02-memory-usefulness.test.ts
git commit -s -m "feat: attach impact context to review requests"
```

## Phase 4: Hardening, Prompt Tuning, And Rollout Gates

### Task 10: Tighten prompt rendering and diagnostics for all new context sources

**Files:**
- Modify: `src/review/prompt.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/schema.ts` if request/result contracts need validation changes
- Test: `tests/review/review-engine.test.ts`
- Test: targeted retrieval/request tests touched in earlier phases

**Step 1: Write the failing test**

Cover:

- prompt includes hybrid memory diagnostics, ranked gotchas, impact slices, and codebase context in stable sections
- prompt stays concise when all context sources are present
- absent or stale context renders clearly without schema breakage

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-engine.test.ts tests/review/review-memory-retrieval.test.ts`
Expected: FAIL until prompt/schema output matches the new request shape.

**Step 3: Write minimal implementation**

Keep prompt sections short and ranked. Avoid dumping full raw slices or all candidates. Expose enough diagnostics for debugging while keeping provider context bounded.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-engine.test.ts tests/review/review-memory-retrieval.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/prompt.ts src/review/contracts.ts src/review/schema.ts tests/review/review-engine.test.ts tests/review/review-memory-retrieval.test.ts
git commit -s -m "feat: harden retrieval prompt rendering"
```

### Task 11: End-to-end regression pass for retrieval usefulness and degradation behavior

**Files:**
- Modify tests only as needed
- Primary tests:
  - `tests/integration/m004-s02-memory-usefulness.test.ts`
  - `tests/integration/m006-s02-indexing-security.test.ts`
  - `tests/cli/local-review-request.test.ts`
  - `tests/review/review-gotchas.test.ts`

**Step 1: Add any missing regression cases**

Specifically cover:

- embeddings unavailable
- tree-sitter unavailable
- no `.gitattributes`
- stale repo index
- no co-change history
- exclusion heuristics false-positive guardrails

**Step 2: Run the focused regression suite**

Run: `npm test -- tests/review/review-memory-retrieval.test.ts tests/review/review-gotchas.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 3: Run the full project test suite**

Run: `npm test`
Expected: PASS.

**Step 4: Run typecheck**

Run: `npm run typecheck`
Expected: PASS.

**Step 5: Commit**

```bash
git add tests/review/review-memory-retrieval.test.ts tests/review/review-gotchas.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "test: cover retrieval upgrade regressions"
```

## Recommended Sequencing Inside Each Phase

Implement in this exact order to minimize churn:

1. Shared parser or storage primitive.
2. Unit test for the new helper.
3. Integrate helper into one caller.
4. Update request builder tests.
5. Update prompt/rendering tests.
6. Run focused regressions.

Do not begin impact slicing before the diff-hunk parser exists.
Do not wire new prompt sections before retrieval ranking and caps are stable.
Do not persist co-change metadata until the in-memory ranking logic is proven by tests.

## Testing Strategy

### Unit tests

- `tests/shared/diff-hunks.test.ts`: diff parsing contracts and edge cases.
- `tests/shared/exclusion-policy.test.ts`: pattern, `.gitattributes`, content heuristics, cheap triage.
- `tests/shared/impact-slicing.test.ts`: changed-line slicing, caller/callee extraction, type defs, fallback behavior.
- `tests/shared/file-ordering.test.ts`: import graph, co-change, and de-bias ranking.
- `tests/review/review-memory-retrieval.test.ts`: BM25, embeddings, RRF, reranking, stale fallback.
- `tests/review/review-gotchas.test.ts`: relevance-ranked gotchas and confidence guardrails.

### Integration tests

- `tests/cli/local-review-request.test.ts`: local request assembly reflects exclusion, memory, impact slices, and ordering.
- `tests/integration/m004-s02-memory-usefulness.test.ts`: useful memory still changes outcomes only when relevant retrieval hits.
- `tests/integration/m006-s02-indexing-security.test.ts`: tree building, storage, index retrieval, and retrieval ranking continue to work together.

### Verification commands

Run after each task's local scope:

- `npm test -- <targeted tests>`

Run after each phase:

- `npm test -- tests/review/review-memory-retrieval.test.ts tests/review/review-gotchas.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m006-s02-indexing-security.test.ts`
- `npm run typecheck`

Run before final merge:

- `npm test`
- `npm run typecheck`

## Risks

### Retrieval quality risk

- Hybrid retrieval can reduce signal if embeddings or fusion overwhelm lexical precision.
- Mitigation: keep BM25 candidate generation and RRF weights visible in diagnostics; cap to top candidates before reranking.

### Prompt bloat risk

- Impact slices plus hybrid memory plus gotchas can exceed useful context size.
- Mitigation: cap every section independently and prefer ranked summaries over raw text dumps.

### Tree-sitter precision risk

- Caller/callee extraction can over-expand or fail on unsupported grammars.
- Mitigation: degrade to current function-boundary behavior or plain changed-line snippets.

### Exclusion false-positive risk

- Heuristics may hide reviewable files.
- Mitigation: treat heuristic exclusion as optional cheap triage at first, keep hardcoded patterns and repo path rules authoritative until validated.

### Storage/migration risk

- New retrieval metadata can complicate SQLite upgrades.
- Mitigation: add only narrow tables/columns needed by the next implemented step, and preserve existing store APIs.

### Hosted/local parity risk

- GitHub mode and local CLI mode have different available metadata.
- Mitigation: define shared scoring helpers that accept optional signals and degrade gracefully when a signal is missing.

## Fallback Plan

If any upgraded component underperforms or becomes unstable, fall back in this order:

1. Hybrid memory retrieval falls back to current BM25 + path proximity in `src/review/review-memory-retrieval.ts`.
2. Relevance-ranked gotchas fall back to current confidence-only filtering in `src/review/review-gotchas.ts`.
3. Impact slicing falls back to current function-boundary expansion in `src/shared/context-expander.ts`.
4. Improved file ordering falls back to current direct match + sibling tree walk in `src/indexing/index-retrieval.ts`.
5. Expanded exclusion logic falls back to current `DEFAULT_EXCLUDED_PATTERNS` and repo-config path filtering.

Every fallback should be implemented inside the same module that owns the upgraded path so it can be tested directly.

## Non-Goals For This Plan

- No external vector database.
- No full repository-wide static call graph service.
- No multi-hop recursive impact expansion.
- No provider-specific LLM reranking service in the first pass.
- No broad refactor of the review engine outside retrieval/context plumbing.

## Suggested First Implementation Slice

If only one slice is implemented first, do this:

1. `src/shared/diff-hunks.ts`
2. `src/shared/exclusion-policy.ts`
3. `src/review/review-gotchas.ts` relevance ranking
4. `src/review/review-memory-retrieval.ts` RRF fusion with deterministic reranking

That sequence gives immediate retrieval-quality wins with minimal prompt and storage churn.

Plan complete and saved to `docs/plans/2026-04-08-retrieval-context-upgrades.md`. Two execution options:

**1. Subagent-Driven (this session)** - I dispatch fresh subagent per task, review between tasks, fast iteration

**2. Parallel Session (separate)** - Open new session with executing-plans, batch execution with checkpoints

**Which approach?**
