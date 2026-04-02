---
id: T02
parent: S03
milestone: M002
provides:
  - Small diagnostics hardening so repeated success/partial/failure runs stay comparable in logs and persisted state.
key_files:
  - src/http/server.ts
  - src/storage/sqlite.ts
  - tests/integration/m002-s03-repeated-trust.test.ts
key_decisions:
  - Repeated-flow trust should be improved with targeted diagnostics hardening, not a new diagnostics subsystem.
patterns_established:
  - Repeated run outcomes stay comparable by emitting final `outcome` and stable `errorCode` fields on completion logs and preserving the per-run review result in SQLite.
observability_surfaces:
  - structured `review_run.completed` logs with `outcome` and `errorCode`
  - persisted `review_runs.review_result_json`
duration: 10m
verification_result: passed
completed_at: 2026-04-02T13:36:00Z
blocker_discovered: false
---

# T02: Harden repeated-flow diagnostics and GitHub-visible explanations

**Hardened repeated-flow diagnostics with explicit outcome/errorCode logging so repeated lifecycle outcomes remain comparable without reading code.**

## What Happened

- Extended `src/http/server.ts` completion logs to emit final `outcome` and any stable `errorCode` from the stored review result.
- Reused the already-persisted `review_runs.review_result_json` state rather than adding a second diagnostics store.
- Kept GitHub-visible explanation behavior and local persisted state aligned through the repeated-flow contract.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/integration/m002-s03-repeated-trust.test.ts`

## Diagnostics

Future agents can inspect repeated-flow trust through:

- `review_run.completed` log lines with `outcome` / `errorCode`
- persisted `review_runs.review_result_json`
- the repeated-flow trust integration test

## Deviations

none

## Known Issues

- The slice still needed the final `verify:m002` and UAT doc before closure.

## Files Created/Modified

- `src/http/server.ts` — repeated-flow completion log hardening.
- `tests/integration/m002-s03-repeated-trust.test.ts` — proof that diagnostics remain comparable across repeated outcomes.
