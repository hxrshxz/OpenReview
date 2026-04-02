# S01 Research — Review publication lifecycle and duplicate suppression

**Milestone:** M002  
**Slice:** S01 — Review publication lifecycle and duplicate suppression  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Stabilize repeated PR review behavior so OpenReview can rerun or review updated PR heads without spamming duplicate outputs or leaving stale inline comments behind.

## Executive recommendation

Build M002/S01 around one core idea: **publication reconciliation**.

The current M001 system can publish stable summary/check surfaces and new inline comments, but it does not yet model lifecycle cleanup strongly enough for repeated real-world PR usage. The first M002 slice should therefore:

- persist inline publication identities per run in a more useful lifecycle form
- define reconciliation rules for what is reused, superseded, or cleaned up on rerun/new head SHA
- prove those rules through repeated-update fixture flows before adding more command or policy complexity

## Key findings

- The highest-leverage seam is `src/github/publisher.ts` plus `src/storage/sqlite.ts`.
- The current state store already persists run/publication rows and inline comment ids; M002/S01 should extend this instead of creating a second lifecycle system.
- The first repeated-usage trust risk is not model quality — it is stale or duplicated publication surfaces across reruns.
- This slice should remain GitHub-flow focused and avoid changing the shared review engine contract unless lifecycle metadata truly belongs there.

## Existing code and patterns

- `src/github/publisher.ts` — existing summary/check/inline publication behavior.
- `src/storage/sqlite.ts` — persisted run/publication state to extend for lifecycle reconciliation.
- `src/http/server.ts` — current runtime wiring where rerun flows already converge.
- `tests/integration/s02-inline-review-flow.test.ts` — current repeated publication foundation to extend into lifecycle reconciliation.

## Constraints

- Preserve the stable summary/check behavior from M001.
- Keep command-triggered and automatic reruns on one orchestration path.
- Make lifecycle failures inspectable; do not silently drop cleanup/reconciliation errors.

## Common pitfalls

- Treating rerun lifecycle as a publisher-only concern instead of a persisted state concern.
- Deleting or overwriting evidence needed for future-agent inspection.
- Adding focused command behavior before repeated publication lifecycle is stable.

## Open risks

- GitHub inline comment update/delete semantics may force partial lifecycle compromises that need explicit diagnostics.
- New head SHAs may require “supersede old comments” rather than true mutation in some cases.

## Sources

- M001 runtime/publisher/store implementation and parallel M002 research pass executed on 2026-04-02.
