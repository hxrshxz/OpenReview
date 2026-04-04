# S01 Research — Review-context memory foundation

**Milestone:** M004  
**Slice:** S01 — Review-context memory foundation  
**Date:** 2026-04-03  
**Status:** Complete

## Slice goal

Add one bounded repo-memory/index artifact that captures reusable repo context and feeds it into both hosted and CLI review requests through the shared review engine path.

## Executive recommendation

Build S01 around a **deterministic review-context memory artifact**, not a full indexing system.

The smallest useful foundation is a shared memory builder that reads a fixed set of review-relevant repo files, normalizes them into a compact context artifact, attaches that artifact to `ReviewRequest`, persists it through the existing run-state path, and exposes a local inspection command. This retires the highest-risk question for M004 — whether deeper repo-aware context can be introduced cleanly — without dragging the project into embeddings, vector databases, or background indexing infrastructure.

## Key findings

- `buildGitHubReviewRequest`, `buildLocalReviewRequest`, and `buildReviewPrompt` are the core seams; that is where memory should be attached and consumed.
- `review_runs.review_request_json` already persists the full request snapshot, so hosted memory context becomes inspectable automatically once added to `ReviewRequest`.
- The local side lacks a dedicated memory inspection surface today; adding `inspect:memory` is the lowest-cost way to make the new artifact inspectable.
- A fixed candidate set such as `README.md`, `package.json`, `tsconfig.json`, and selected `docs/*.md` files is enough for a first bounded memory foundation that works for both GitHub and CLI flows.

## Existing code and patterns

- `src/github/review-request.ts` — shared hosted review-request builder where remote memory loading should hook in.
- `src/cli/local-review-request.ts` — local review-request builder where the same memory artifact should be attached.
- `src/review/prompt.ts` — shared prompt attachment point for repo-memory context.
- `src/review/schema.ts` and `src/review/contracts.ts` — canonical request schema/types to extend with memory context.
- `tests/support/git-fixture.ts` — fixture repo seam to seed deterministic memory files for CLI/integration proof.
- `scripts/inspect-runs.ts` — existing hosted inspection surface that will automatically expose persisted request memory once the contract is extended.

## Constraints

- Keep the memory artifact bounded, deterministic, and cheap to build.
- Do not introduce background jobs, embeddings, vector stores, or external services in S01.
- The same memory shape must work for both GitHub and CLI review requests.
- Memory context must remain inspectable and must not silently bypass existing review-policy behavior.

## Common pitfalls

- Turning the slice into a generic indexing platform instead of one small review-context artifact.
- Fetching too many files or trying to recursively crawl the whole repository in the first slice.
- Adding memory only to prompt construction without attaching it to the request contract, which would make it hard to inspect or reuse later.
- Duplicating GitHub and local memory-building logic instead of sharing one normalization path.

## Open risks

- If the fixed file-candidate list is too narrow, the slice may under-prove usefulness; if it is too broad, the prompt becomes noisy.
- Overly verbose memory excerpts can bloat prompts and make later usefulness proof harder.

## Sources

- Current OpenReview code in `src/github/review-request.ts`, `src/cli/local-review-request.ts`, `src/review/prompt.ts`, `src/review/schema.ts`, `src/review/contracts.ts`, and `tests/support/git-fixture.ts`.
- Parallel scout/worker subagent passes run on 2026-04-03 against the current repository state.
