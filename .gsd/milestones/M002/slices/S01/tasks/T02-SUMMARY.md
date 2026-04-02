---
id: T02
parent: S01
milestone: M002
provides:
  - Publication reconciliation behavior that supersedes stale inline comments and persists lifecycle state for later inspection.
key_files:
  - src/github/publisher.ts
  - src/storage/sqlite.ts
  - tests/github/review-lifecycle.test.ts
  - tests/integration/m002-s01-review-lifecycle.test.ts
key_decisions:
  - Newer runs should explicitly supersede stale inline publication from prior runs instead of letting stale inline comments accumulate.
patterns_established:
  - Lifecycle reconciliation is modeled as persisted publication state plus explicit GitHub cleanup behavior, while stable summary/check surfaces continue to be reused.
observability_surfaces:
  - persisted `review_publications.superseded_by_run_id`
  - `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts`
  - `npm run typecheck`
duration: 20m
verification_result: passed
completed_at: 2026-04-02T12:52:00Z
blocker_discovered: false
---

# T02: Implement publication reconciliation state and behavior

**Implemented stale inline publication reconciliation and persisted supersession state for repeated PR review flows.**

## What Happened

- Extended `src/storage/sqlite.ts` so publication state can record supersession via `supersededByRunId` and stays forward-compatible by ensuring missing columns exist.
- Extended `src/github/publisher.ts` with `deleteReviewComment` support and explicit stale-inline cleanup before newer runs publish fresh inline comments.
- Reconciled stale inline publication only across runs, while preserving stable summary/check reuse from M001.
- Greened the lifecycle contract and integration tests.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts`

## Diagnostics

Future agents can inspect lifecycle reconciliation through:

- `review_publications.superseded_by_run_id`
- `tests/github/review-lifecycle.test.ts`
- `tests/integration/m002-s01-review-lifecycle.test.ts`

## Deviations

none

## Known Issues

- The slice still needs `verify:m002-s01` and the sandbox UAT doc before closure.

## Files Created/Modified

- `src/storage/sqlite.ts` — supersession lifecycle state.
- `src/github/publisher.ts` — stale inline cleanup and lifecycle reconciliation.
- `tests/github/review-lifecycle.test.ts` — contract proof.
- `tests/integration/m002-s01-review-lifecycle.test.ts` — runtime reconciliation proof.
