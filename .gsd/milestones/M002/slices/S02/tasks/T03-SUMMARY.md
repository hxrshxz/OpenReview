---
id: T03
parent: S02
milestone: M002
provides:
  - A dedicated verify command and manual sandbox proof path for focused commands and effective repo controls.
key_files:
  - scripts/verify-m002-s02.ts
  - docs/uat/m002-s02-focused-controls.md
  - package.json
key_decisions:
  - Focused rerun behavior should be provable through one command and one sandbox checklist, not only through integration tests.
patterns_established:
  - Interactive workflow slices get their own verify command so agents can validate focused behavior without rerunning the entire milestone suite.
observability_surfaces:
  - `npm run verify:m002-s02`
  - `docs/uat/m002-s02-focused-controls.md`
duration: 10m
verification_result: passed
completed_at: 2026-04-02T13:11:00Z
blocker_discovered: false
---

# T03: Add slice verify flow and sandbox proof

**Added the focused-command verify command and sandbox proof doc for M002/S02.**

## What Happened

- Added `scripts/verify-m002-s02.ts`.
- Added the `verify:m002-s02` package script.
- Added `docs/uat/m002-s02-focused-controls.md`.
- Verified the focused-command slice through typecheck, targeted tests, and the new verify command.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts`
- `npm run verify:m002-s02`

## Diagnostics

Future agents can inspect the slice through:

- `npm run verify:m002-s02`
- `docs/uat/m002-s02-focused-controls.md`
- persisted request snapshots and structured logs with `pathScope`

## Deviations

none

## Known Issues

- M002 still needs the final repeated-flow diagnostics/trust slice.

## Files Created/Modified

- `scripts/verify-m002-s02.ts` — focused-rerun verify command.
- `docs/uat/m002-s02-focused-controls.md` — manual sandbox proof path.
- `package.json` — added `verify:m002-s02`.
