---
id: T01
parent: S03
milestone: M001
provides:
  - Executable failing S03 CLI parity contracts and the minimum local CLI scaffolding needed to keep failures focused on missing slice behavior.
key_files:
  - .gsd/milestones/M001/slices/S03/S03-RESEARCH.md
  - .gsd/milestones/M001/slices/S03/S03-PLAN.md
  - .gsd/milestones/M001/slices/S03/tasks/T01-PLAN.md
  - src/cli/git-diff.ts
  - src/cli/local-review-request.ts
  - src/cli/output-renderer.ts
  - src/cli/main.ts
  - tests/cli/local-review-request.test.ts
  - tests/cli/output-renderer.test.ts
  - tests/integration/s03-cli-review.test.ts
key_decisions:
  - S03 should bootstrap as a thin local adapter over the existing shared review boundary rather than inventing a second review system.
patterns_established:
  - New slice entrypoints begin as named failing tests plus stable placeholder modules so red assertions localize missing behavior cleanly.
observability_surfaces:
  - `npm test -- tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`
  - `npm run typecheck`
duration: 10m
verification_result: passed
completed_at: 2026-04-02T11:42:00Z
blocker_discovered: false
---

# T01: Add S03 CLI contract tests and scaffolding

**Added the S03 research/plan artifacts and a cleanly failing CLI parity contract suite for local request building, rendering, and the CLI entrypoint.**

## What Happened

- Added `.gsd/milestones/M001/slices/S03/S03-RESEARCH.md` and `.gsd/milestones/M001/slices/S03/S03-PLAN.md`.
- Added the S03 T01 plan.
- Added placeholder local CLI modules under `src/cli/` for git diff collection, request shaping, output rendering, and the CLI entrypoint.
- Added `tests/cli/local-review-request.test.ts`, `tests/cli/output-renderer.test.ts`, and `tests/integration/s03-cli-review.test.ts`.
- Verified the suite is intentionally red only on the missing S03 behaviors, not on missing imports or toolchain bootstrap issues.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`

Result: the new S03 suite is intentionally red on the expected boundaries:

- `S03_LOCAL_REVIEW_REQUEST_NOT_IMPLEMENTED`
- `S03_OUTPUT_RENDERER_NOT_IMPLEMENTED`
- `S03_CLI_NOT_IMPLEMENTED`

## Diagnostics

Future agents can inspect the current S03 boundary by running the targeted S03 test command above. The failing assertions already localize the missing behavior to request shaping, local rendering, and CLI execution.

## Deviations

none

## Known Issues

- S03 behavior is not implemented yet; the new tests are intentionally red until T02–T04 land.

## Files Created/Modified

- `.gsd/milestones/M001/slices/S03/S03-RESEARCH.md` — S03 research findings and execution order.
- `.gsd/milestones/M001/slices/S03/S03-PLAN.md` — S03 slice goal, verification, and task breakdown.
- `.gsd/milestones/M001/slices/S03/tasks/T01-PLAN.md` — authoritative execution contract for T01.
- `src/cli/git-diff.ts` — placeholder local git diff seam.
- `src/cli/local-review-request.ts` — placeholder canonical local request builder.
- `src/cli/output-renderer.ts` — placeholder local renderer seam.
- `src/cli/main.ts` — placeholder CLI entrypoint.
- `tests/cli/local-review-request.test.ts` — failing local request parity tests.
- `tests/cli/output-renderer.test.ts` — failing local renderer tests.
- `tests/integration/s03-cli-review.test.ts` — failing composed CLI parity test.
