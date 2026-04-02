---
id: T01
parent: S04
milestone: M001
provides:
  - Executable red S04 operational/runtime contract plus the initial self-host env scaffold.
key_files:
  - .gsd/milestones/M001/slices/S04/S04-RESEARCH.md
  - .gsd/milestones/M001/slices/S04/S04-PLAN.md
  - .gsd/milestones/M001/slices/S04/tasks/T01-PLAN.md
  - tests/integration/s04-self-host-runtime.test.ts
  - .env.example
key_decisions:
  - S04 should prove one supported self-host path with explicit startup/build/verify surfaces rather than implying deployability from earlier slice internals.
patterns_established:
  - Final operational slices start with an explicit runtime contract that checks for real start-path and verify-command surfaces before packaging work begins.
observability_surfaces:
  - `npm test -- tests/integration/s04-self-host-runtime.test.ts`
  - `npm run typecheck`
duration: 10m
verification_result: passed
completed_at: 2026-04-02T12:08:00Z
blocker_discovered: false
---

# T01: Add S04 runtime/deployment contracts and scaffolding

**Added the S04 research/plan artifacts, a cleanly failing self-host runtime contract, and the initial env scaffold.**

## What Happened

- Added `.gsd/milestones/M001/slices/S04/S04-RESEARCH.md` and `.gsd/milestones/M001/slices/S04/S04-PLAN.md`.
- Added the S04 T01 plan.
- Added `tests/integration/s04-self-host-runtime.test.ts` to express the operational contract: the repo must expose a real start path and a final verify command.
- Added `.env.example` so the self-host path has an explicit env scaffold.
- Verified the new contract fails on the missing self-host/runtime proof behavior rather than import/bootstrap noise.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/integration/s04-self-host-runtime.test.ts`

Result: the S04 test is intentionally red because the repo does not yet expose the required `start` and `verify:m001` package scripts. That is the correct failure boundary for T02/T03.

## Diagnostics

Future agents can inspect the current S04 boundary by running the targeted S04 integration test. The red assertion already localizes the missing operational proof surface to startup/verify packaging rather than runtime composition internals.

## Deviations

none

## Known Issues

- The server is not yet packaged behind a supported self-host start path.
- The final milestone verify command does not exist yet.

## Files Created/Modified

- `.gsd/milestones/M001/slices/S04/S04-RESEARCH.md` — S04 research findings and execution order.
- `.gsd/milestones/M001/slices/S04/S04-PLAN.md` — S04 slice goal, verification, and tasks.
- `.gsd/milestones/M001/slices/S04/tasks/T01-PLAN.md` — authoritative execution contract for T01.
- `tests/integration/s04-self-host-runtime.test.ts` — failing operational runtime contract.
- `.env.example` — initial self-host env scaffold.
