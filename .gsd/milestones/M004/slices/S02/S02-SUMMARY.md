---
id: S02
parent: M004
milestone: M004
provides:
  - Deterministic bounded retrieval on top of repo-memory foundations
  - Retrieval hit/miss/stale diagnostics persisted on hosted and local review requests
  - A usefulness proof showing memory changes review behavior only when the right source is selected
requires:
  - slice: S01
    provides: Bounded repo-memory artifact attached to hosted and CLI review requests
affects:
  - S03
  - S04
key_files:
  - src/review/review-memory-retrieval.ts
  - src/review/review-memory.ts
  - src/review/prompt.ts
  - src/cli/output-renderer.ts
  - tests/review/review-memory-retrieval.test.ts
  - tests/integration/m004-s02-memory-usefulness.test.ts
  - scripts/verify-m004-s02.ts
key_decisions:
  - Memory usefulness is proven through deterministic provider behavior, not subjective LLM judgment.
  - Retrieval state lives on the canonical memory artifact so hit, miss, and stale cases remain inspectable.
patterns_established:
  - Deterministic bounded retrieval with stable tie-breaking and explicit stale handling
  - CLI output plus inspect scripts as complementary local retrieval diagnostics surfaces
observability_surfaces:
  - npm run inspect:memory
  - npm run inspect:runs
  - npm run verify:m004-s02
drill_down_paths: []
duration: 1h05m
verification_result: passed
completed_at: 2026-04-03T01:10:00Z
---

# S02: Memory-backed review usefulness proof

**OpenReview now retrieves a bounded subset of repo memory deterministically, and the resulting review behavior changes only when the right context is selected.**

## What Happened

S02 layered deterministic retrieval on top of the raw repo-memory artifact introduced in S01. Instead of dumping the full memory blob into every prompt, OpenReview now ranks bounded memory sources against the current diff and changed files, records whether retrieval was a hit, miss, or stale, and persists that state on the same `memoryContext` contract already carried by hosted and local review requests.

Prompt construction now consumes the selected subset plus a concise retrieval summary, and the local CLI renderer exposes selection diagnostics directly. That makes memory behavior inspectable in the user loop as well as through inspection scripts.

Most importantly, the slice added a real usefulness proof: deterministic provider fixtures return a materially different review only when the architecture note about raw request bodies is retrieved. Without retrieved memory, the same request remains neutral. That turns “memory helps” into an executable claim rather than a prompt-quality guess.

## Verification

- `npm test -- tests/review/review-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/m004-s01-review-memory.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
- `npm run verify:m004-s02`
- `npm test`
- `npm run typecheck`

## Requirements Advanced

- R020 — Proved the repo-memory foundation can change review behavior predictably and remain inspectable when retrieval hits, misses, or is stale.

## Requirements Validated

- none

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

none

## Known Limitations

- Retrieval is still keyword-based and bounded; it is not yet a richer semantic retrieval system.
- Hosted usefulness proof uses deterministic fixtures rather than live model behavior, by design.

## Follow-ups

- Reuse retrieval diagnostics and memory seams when building the first new expansion surface in S03.
- Use the same deterministic proof style in S04 when validating the final assembled M004 product loop.

## Files Created/Modified

- `src/review/review-memory-retrieval.ts` — added deterministic retrieval and stale handling.
- `src/review/contracts.ts` — extended repo-memory diagnostics with retrieval state.
- `src/review/schema.ts` — added schema support for selected sources and retrieval diagnostics.
- `src/github/review-request.ts` — attached selected memory and retrieval diagnostics to hosted requests.
- `src/cli/local-review-request.ts` — attached selected memory and retrieval diagnostics to local requests.
- `src/review/prompt.ts` — switched prompt construction to selected memory and retrieval summaries.
- `src/cli/output-renderer.ts` — exposed local memory retrieval diagnostics in CLI output.
- `scripts/inspect-memory.ts` — now inspects selected retrieval output for a chosen local target.
- `scripts/verify-m004-s02.ts` — added the slice-level usefulness proof command.
- `tests/review/review-memory-retrieval.test.ts` — added hit/miss/stale retrieval coverage.
- `tests/integration/m004-s02-memory-usefulness.test.ts` — added hosted + CLI usefulness proof.
- `tests/cli/output-renderer.test.ts` — added CLI retrieval diagnostics coverage.
- `docs/uat/m004-s02-memory-usefulness.md` — documented the manual usefulness proof path.
- `package.json` — exposed `verify:m004-s02`.

## Forward Intelligence

### What the next slice should know
- The new surface in S03 should consume `memoryContext` and its retrieval diagnostics directly rather than inventing a second context-debug model.

### What's fragile
- Retrieval is intentionally simple and will overfit if fixture docs become too broad or too keyword-dense; keep new proof fixtures targeted.

### Authoritative diagnostics
- `npm run inspect:memory` is now the fastest trustworthy signal when local retrieval behavior looks wrong, while `inspect:runs` remains the hosted counterpart.

### What assumptions changed
- S01’s full-memory attachment was enough for a foundation, but it was not a truthful usefulness proof; deterministic retrieval and selection diagnostics were the necessary next layer.
