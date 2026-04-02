---
id: T01
parent: S02
milestone: M001
provides:
  - Executable failing S02 contracts for repo policy, inline publication, command parsing, and the composed inline-review flow.
key_files:
  - .gsd/milestones/M001/slices/S02/S02-RESEARCH.md
  - .gsd/milestones/M001/slices/S02/S02-PLAN.md
  - .gsd/milestones/M001/slices/S02/tasks/T01-PLAN.md
  - tests/config/repo-config.test.ts
  - tests/github/inline-publisher.test.ts
  - tests/github/command-handler.test.ts
  - tests/integration/s02-inline-review-flow.test.ts
key_decisions:
  - S02 should extend the existing S01 seams with test-first contracts instead of widening the architecture before repo policy, inline publication, and commands are specified.
patterns_established:
  - Add new slice behavior as named failing tests plus stable placeholder modules so red assertions describe the missing contract instead of import/bootstrap noise.
observability_surfaces:
  - `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts`
  - `npm run typecheck`
duration: 15m
verification_result: passed
completed_at: 2026-04-02T10:45:50Z
blocker_discovered: false
---

# T01: Add S02 contract tests and repo-policy scaffolding

**Added the S02 research/plan artifacts and a cleanly failing contract suite for repo controls, inline publication, command parsing, and the composed inline-review flow.**

## What Happened

Planned S02 in the repo and bootstrapped the slice in the same test-first pattern used for S01.

- Added `.gsd/milestones/M001/slices/S02/S02-RESEARCH.md` capturing the S02 research conclusions and execution order.
- Added `.gsd/milestones/M001/slices/S02/S02-PLAN.md` plus task plans `T01-PLAN.md` through `T04-PLAN.md`.
- Added `tests/config/repo-config.test.ts` to lock the first repo-policy parsing/validation contract.
- Added `tests/github/inline-publisher.test.ts` to lock mapped inline publication and explicit unmapped degradation behavior.
- Added `tests/github/command-handler.test.ts` to lock minimal PR command parsing and stable unsupported-command handling.
- Added `tests/integration/s02-inline-review-flow.test.ts` to express the composed S02 expectation: repo policy affects the review request and inline comments publish while stable summary/check surfaces remain intact.
- Added scaffold modules `src/config/repo-config.ts`, `src/github/inline-publisher.ts`, and `src/github/command-handler.ts` so the suite runs cleanly and fails on missing S02 behavior rather than missing files/imports.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts`

Result: the suite is intentionally red, but the failures are the right ones:

- `S02_REPO_CONFIG_NOT_IMPLEMENTED`
- `S02_INLINE_PUBLISHER_NOT_IMPLEMENTED`
- `S02_COMMAND_HANDLER_NOT_IMPLEMENTED`
- the composed integration assertion fails because repo policy shaping and inline publication are not implemented yet

That means the bootstrap goal is met: no setup/import/runtime harness failures, only slice-behavior failures.

## Diagnostics

Future agents can inspect the current S02 boundary by running the targeted S02 test command above. The red assertions already localize the missing behavior to repo config parsing, inline publication, command parsing, and policy-aware composed runtime behavior.

## Deviations

none

## Known Issues

- S02 behavior is not implemented yet; the new tests are intentionally red until T02–T04 land.
- The current runtime does not yet shape requests with repo policy or publish inline comments, so the S02 integration test fails at the expected assertion boundary.

## Files Created/Modified

- `.gsd/milestones/M001/slices/S02/S02-RESEARCH.md` — S02 research findings and recommended execution order.
- `.gsd/milestones/M001/slices/S02/S02-PLAN.md` — slice goal, verification, observability, and task breakdown.
- `.gsd/milestones/M001/slices/S02/tasks/T01-PLAN.md` — authoritative execution contract for T01.
- `.gsd/milestones/M001/slices/S02/tasks/T02-PLAN.md` — repo-policy shaping task contract.
- `.gsd/milestones/M001/slices/S02/tasks/T03-PLAN.md` — inline publication task contract.
- `.gsd/milestones/M001/slices/S02/tasks/T04-PLAN.md` — command/rerun/proof task contract.
- `src/config/repo-config.ts` — placeholder repo config module with stable invalid-config error type.
- `src/github/inline-publisher.ts` — placeholder inline publication seam.
- `src/github/command-handler.ts` — placeholder PR command parsing seam.
- `tests/config/repo-config.test.ts` — failing repo-policy contract tests.
- `tests/github/inline-publisher.test.ts` — failing inline publication contract tests.
- `tests/github/command-handler.test.ts` — failing PR command contract tests.
- `tests/integration/s02-inline-review-flow.test.ts` — failing composed S02 integration contract.
