# S02: Memory-backed review usefulness proof

**Goal:** Prove that bounded repo memory changes review behavior in a deterministic fixture workflow and that retrieval hit/miss/stale state remains inspectable in both hosted and CLI flows.
**Demo:** Run the same hosted and local review fixtures with and without relevant retrieved memory; the deterministic provider stub returns a materially different review only when the bounded retrieval selector includes the right memory excerpt, and `inspect:memory` / `inspect:runs` expose why retrieval hit, missed, or was treated as stale.

## Must-Haves

- A deterministic retrieval step selects a bounded subset of repo memory and records why those sources were chosen or skipped. (R020)
- Hosted and CLI review flows expose the same retrieval diagnostics for hit, miss, and stale-memory cases. (R020)
- One truthful fixture proof shows memory-backed context changes review output without relying on subjective LLM quality judgments. (R020)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: no

## Verification

- `npm test -- tests/review/review-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/m004-s01-review-memory.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
- `npm run verify:m004-s02` — proves hosted + CLI usefulness delta and retrieval hit/miss/stale diagnostics with deterministic fixtures.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: persisted `reviewRequest.memoryContext` includes retrieval diagnostics such as selection status, chosen source paths, bounded counts, and stale/miss reason.
- Inspection surfaces: `npm run inspect:memory -- --cwd <repo> --target staged`, `npm run inspect:runs`, and `npm run verify:m004-s02`.
- Failure visibility: retrieval exposes `hit | miss | stale`, the request head SHA, the memory head SHA, selected source count, and an explicit reason when no source is attached to the prompt.
- Redaction constraints: diagnostics can name bounded source paths and excerpts already approved for memory, but must not dump arbitrary repo files, secrets, or unbounded prompt text.

## Integration Closure

- Upstream surfaces consumed: `src/review/review-memory.ts`, `src/review/prompt.ts`, hosted/local review-request builders, persisted run-state inspection, and the existing CLI rendering path.
- New wiring introduced in this slice: deterministic retrieval selection on top of S01 memory, persisted retrieval diagnostics, usefulness-proof fixtures, and a slice-level verification script.
- What remains before the milestone is truly usable end-to-end: S03 still has to prove one new product surface on the shared runtime, and S04 must prove final integrated expansion behavior.

## Tasks

- [x] **T01: Add failing usefulness and retrieval-diagnostics contracts** `est:1h`
  - Why: The slice needs deterministic proof targets before changing retrieval behavior, otherwise “usefulness” turns into subjective prompt tweaking.
  - Files: `tests/review/review-memory-retrieval.test.ts`, `tests/integration/m004-s02-memory-usefulness.test.ts`, `tests/cli/output-renderer.test.ts`, `tests/support/git-fixture.ts`
  - Do: Add failing tests for deterministic source selection, bounded tie-breaking, hit/miss/stale diagnostics, and a fixture review where the provider stub only emits the expected finding when the right memory source is retrieved. Extend the fixture repo so one scenario has relevant memory, one has a retrieval miss, and one exercises stale-memory handling via an explicit head-SHA mismatch seam.
  - Verify: `npm test -- tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/cli/output-renderer.test.ts`
  - Done when: The failing assertions point specifically at missing retrieval selection/usefulness proof behavior and missing diagnostic surfaces.
- [x] **T02: Implement bounded deterministic retrieval and request/prompt diagnostics** `est:1h30m`
  - Why: S01 proved memory attachment; S02 exists to prove that memory is selected and used in a predictable, inspectable way instead of being dumped wholesale into every prompt.
  - Files: `src/review/contracts.ts`, `src/review/schema.ts`, `src/review/review-memory.ts`, `src/review/review-memory-retrieval.ts`, `src/review/prompt.ts`, `src/github/review-request.ts`, `src/cli/local-review-request.ts`, `src/cli/output-renderer.ts`
  - Do: Add a retrieval layer separate from raw memory building. Deterministically rank/select a small number of memory sources using review-relevant signals already available at request-build time (changed files, path scope, and stable candidate order as the tie-breaker). Persist retrieval diagnostics on the request, detect and label stale memory when the memory head SHA does not match the active review head SHA, and keep miss/stale states non-fatal. Update prompt construction so only the selected bounded retrieval payload is included, along with a concise diagnostic summary.
  - Verify: `npm test -- tests/review/review-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/m004-s01-review-memory.test.ts tests/integration/m004-s02-memory-usefulness.test.ts && npm run typecheck`
  - Done when: Hosted and CLI requests carry the same retrieval status and selected-source diagnostics, and prompt contents change predictably based on retrieval outcome.
- [x] **T03: Add proof command and operator inspection path for usefulness** `est:45m`
  - Why: The slice is only useful if a future agent can prove the behavior delta and inspect why retrieval succeeded or failed without reading test internals.
  - Files: `scripts/inspect-memory.ts`, `scripts/inspect-runs.ts`, `scripts/verify-m004-s02.ts`, `docs/uat/m004-s02-memory-usefulness.md`, `package.json`
  - Do: Extend `inspect:memory` so it can show retrieval output for a chosen local target, add any compact retrieval fields needed in `inspect:runs`, and write `verify:m004-s02` to compare baseline vs memory-backed review outcomes for both hosted and CLI fixtures. The verify script should assert the usefulness delta, then assert hit/miss/stale diagnostics are visible through the inspection surfaces.
  - Verify: `npm run verify:m004-s02`
  - Done when: One command proves the memory-backed output delta and the corresponding retrieval diagnostics without external services or nondeterministic assertions.

## Files Likely Touched

- `src/review/contracts.ts`
- `src/review/schema.ts`
- `src/review/review-memory.ts`
- `src/review/review-memory-retrieval.ts`
- `src/review/prompt.ts`
- `src/github/review-request.ts`
- `src/cli/local-review-request.ts`
- `src/cli/output-renderer.ts`
- `scripts/inspect-memory.ts`
- `scripts/inspect-runs.ts`
- `scripts/verify-m004-s02.ts`
- `tests/review/review-memory.test.ts`
- `tests/review/review-memory-retrieval.test.ts`
- `tests/cli/local-review-request.test.ts`
- `tests/cli/output-renderer.test.ts`
- `tests/integration/m004-s01-review-memory.test.ts`
- `tests/integration/m004-s02-memory-usefulness.test.ts`
- `tests/support/git-fixture.ts`
- `docs/uat/m004-s02-memory-usefulness.md`
- `package.json`

## Pitfalls

- Do not make the proof depend on subjective model quality or prompt luck; use deterministic provider fixtures that change behavior only when the expected memory source is retrieved.
- Do not retrieve the full memory blob or rely on filesystem/object iteration order; selection must stay bounded and use stable tie-breakers.
- Do not hide retrieval state only in prompt text or logs; persist it on the canonical request/inspection surfaces so misses and stale cases are debuggable later.
- Do not bypass repo policy/path scope while proving usefulness; memory retrieval still has to respect the shared review contract established earlier.
- Do not mark miss/stale retrieval as a hard runtime failure; the review should continue with explicit diagnostics so the system remains supportable.
- Do not forget to create a real stale-memory test seam; if every path always rebuilds memory from the current head, the stale branch will never actually be proven.
