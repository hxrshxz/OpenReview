---
id: T01
parent: S02
milestone: M002
provides:
  - Focused-command precedence and effective-scope visibility contracts.
key_files:
  - tests/github/focused-command.test.ts
  - tests/integration/m002-s02-focused-rerun.test.ts
  - .gsd/milestones/M002/slices/S02/S02-PLAN.md
  - .gsd/milestones/M002/slices/S02/S02-RESEARCH.md
key_decisions:
  - M002/S02 should prove focused-scope precedence and inspectability before broadening the command surface.
patterns_established:
  - Focused rerun work starts as effective-scope contracts layered on top of the already-stable M002/S01 lifecycle path.
observability_surfaces:
  - `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts`
  - `npm run typecheck`
duration: 10m
verification_result: passed
completed_at: 2026-04-02T13:09:00Z
blocker_discovered: false
---

# T01: Add focused-command and effective-policy contracts

**Added the focused-command precedence and effective-scope visibility contracts for M002/S02.**

## What Happened

- Added `tests/github/focused-command.test.ts` to express the precedence metadata contract for focused commands.
- Added `tests/integration/m002-s02-focused-rerun.test.ts` to prove focused commands travel through the shared runtime path and visibly shape effective policy.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts`

## Diagnostics

Future agents can inspect focused-command behavior through the two targeted S02 test files.

## Deviations

- The implementation landed quickly enough that the new contracts turned green immediately after adding the explicit precedence metadata.

## Known Issues

- The slice still needed the dedicated verify command/UAT path before closure.

## Files Created/Modified

- `tests/github/focused-command.test.ts` — focused precedence contract.
- `tests/integration/m002-s02-focused-rerun.test.ts` — composed focused-rerun proof.
- `.gsd/milestones/M002/slices/S02/S02-RESEARCH.md` — focused-controls research summary.
- `.gsd/milestones/M002/slices/S02/S02-PLAN.md` — slice execution contract.
