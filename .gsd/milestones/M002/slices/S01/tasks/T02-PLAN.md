---
estimated_steps: 5
estimated_files: 4
---

# T02: Implement publication reconciliation state and behavior

**Slice:** S01 — Review publication lifecycle and duplicate suppression
**Milestone:** M002

## Description

Make repeated review behavior stable by reconciling stale inline publication state across reruns and new head SHAs. This task extends the existing publisher/store seams so prior inline comments are explicitly superseded or cleaned up instead of accumulating silently.

## Steps

1. Extend publication state to record lifecycle/supersession information.
2. Add the minimal GitHub publisher capability needed to delete or supersede stale inline comments.
3. Reconcile stale inline publication before publishing new inline findings on a newer run.
4. Keep summary/check stability unchanged while surfacing lifecycle diagnostics explicitly.
5. Green the lifecycle contract and integration tests.

## Must-Haves

- [ ] Stale inline comments are reconciled explicitly on newer runs.
- [ ] Publication state remains inspectable after reconciliation.

## Verification

- `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts`
- `npm run typecheck`

## Observability Impact

- Signals added/changed: superseded publication state and stale-inline cleanup behavior.
- How a future agent inspects this: review lifecycle tests and persisted publication state.
- Failure state exposed: reconciliation failures remain explicit rather than silently accumulating stale comments.

## Inputs

- M002/S01 lifecycle contracts from T01.
- Existing publisher/store/runtime behavior from M001.

## Expected Output

- Updated publisher/store/runtime code with explicit lifecycle reconciliation behavior.