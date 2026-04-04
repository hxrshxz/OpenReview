---
id: S01
parent: M004
milestone: M004
provides:
  - A bounded repo-memory artifact attached to hosted and CLI review requests
  - Shared repo-memory loading from fixed review-relevant repository files
  - Direct local memory inspection via inspect:memory
requires: []
affects:
  - S02
  - S03
key_files:
  - src/review/review-memory.ts
  - src/review/contracts.ts
  - src/review/schema.ts
  - src/github/review-request.ts
  - src/cli/local-review-request.ts
  - scripts/inspect-memory.ts
key_decisions:
  - M004 starts with deterministic review-context memory rather than a full indexing platform.
  - Repo memory is part of the shared ReviewRequest contract so it is persisted and inspectable.
patterns_established:
  - Fixed-candidate repo context loading for bounded, review-relevant memory
  - Hosted persistence plus local direct inspection as the two memory-observability surfaces
observability_surfaces:
  - npm run inspect:memory
  - npm run inspect:runs
  - npm run verify:m004-s01
drill_down_paths: []
duration: 1h05m
verification_result: passed
completed_at: 2026-04-03T00:42:00Z
---

# S01: Review-context memory foundation

**OpenReview now builds one bounded repo-memory artifact from fixed review-relevant files and attaches it to both hosted and CLI review requests.**

## What Happened

S01 added a new shared `memoryContext` field to `ReviewRequest`, extended schema validation accordingly, and implemented a deterministic repo-memory builder that reads a fixed set of review-relevant files such as `README.md`, `package.json`, `tsconfig.json`, and selected docs. The artifact stays bounded by design and is normalized into compact sources plus a summary.

That memory context is now loaded by both `buildGitHubReviewRequest` and `buildLocalReviewRequest`, and prompt construction includes a dedicated Repo Memory section. Hosted runs automatically persist the artifact inside the already-stored request snapshot, while local workflows can inspect it directly through `inspect:memory`.

The slice also updated fixture repos and integration coverage so future memory usefulness work can build on a real shared context seam instead of retrofitting it later.

## Verification

- `npm test -- tests/review/review-memory.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s01-review-memory.test.ts`
- `npm run verify:m004-s01`
- `npm test`
- `npm run typecheck`

## Requirements Advanced

- R020 — Established the first bounded repo-memory/index artifact and attached it to the shared review path.

## Requirements Validated

- none

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

none

## Known Limitations

- Memory uses a fixed candidate list and deterministic excerpts; it does not yet rank, retrieve, or prove usefulness beyond basic attachment.
- GitHub-side memory is limited to files fetchable by explicit path, not recursive repository crawling.

## Follow-ups

- Use the persisted/local memory artifact in S02 to prove memory-backed review usefulness and retrieval diagnostics.
- Reuse the same memory seam in S03 so any new surface does not need its own context model.

## Files Created/Modified

- `src/review/contracts.ts` — added `ReviewMemoryContext` and `memoryContext` on `ReviewRequest`.
- `src/review/schema.ts` — added request-schema validation/normalization for repo memory.
- `src/review/review-memory.ts` — added the shared bounded repo-memory builder and GitHub/local loaders.
- `src/github/review-request.ts` — attached repo memory to hosted review requests.
- `src/cli/local-review-request.ts` — attached repo memory to local review requests.
- `src/review/prompt.ts` — added repo-memory prompt inclusion.
- `scripts/inspect-memory.ts` — added local direct memory inspection.
- `scripts/verify-m004-s01.ts` — added slice-level proof command.
- `tests/review/review-memory.test.ts` — added repo-memory contract coverage.
- `tests/cli/local-review-request.test.ts` — added local request memory assertions.
- `tests/integration/m004-s01-review-memory.test.ts` — added hosted + CLI memory integration coverage.
- `tests/support/git-fixture.ts` — seeded fixture repos with stable memory sources.
- `docs/uat/m004-s01-review-memory.md` — documented the manual proof path.
- `package.json` — exposed `inspect:memory` and `verify:m004-s01`.

## Forward Intelligence

### What the next slice should know
- The easiest usefulness proof is to make provider stubs respond differently based on memory content present in the prompt instead of trying to benchmark subjective quality too early.

### What's fragile
- The fixed candidate set is intentionally narrow; if S02 tries to prove usefulness on files outside that set without adjusting inputs, it may under-prove value.

### Authoritative diagnostics
- `npm run inspect:memory` plus persisted `reviewRequest.memoryContext` inside `inspect:runs` are the fastest trustworthy signals when memory attachment regresses.

### What assumptions changed
- The first repo-memory slice did not need a background indexer; deterministic file-based memory was enough to establish the shared context seam safely.
