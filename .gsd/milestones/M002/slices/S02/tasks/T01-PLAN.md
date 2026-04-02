---
estimated_steps: 4
estimated_files: 3
---

# T01: Add focused-command and effective-policy contracts

**Slice:** S02 — Focused commands and effective repo controls
**Milestone:** M002

## Description

Bootstrap M002/S02 with explicit contracts for focused commands and effective-policy visibility. This task adds the failing tests for focused reruns and the smallest scaffolding needed so later work turns clean red assertions green.

## Steps

1. Add `tests/github/focused-command.test.ts`.
2. Add `tests/integration/m002-s02-focused-rerun.test.ts`.
3. Ensure the tests execute cleanly without setup/import noise.
4. Keep failures localized to missing focused-policy behavior.

## Must-Haves

- [ ] The new focused-command tests execute cleanly.
- [ ] Remaining failures describe missing focused-policy precedence/visibility behavior.

## Verification

- `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts` (expected red assertions only)
- `npm run typecheck`

## Observability Impact

- Signals added/changed: named focused-policy lifecycle contracts.
- How a future agent inspects this: run the targeted M002/S02 tests.
- Failure state exposed: missing focused-scope visibility becomes explicit in test assertions.

## Inputs

- `.gsd/milestones/M002/slices/S02/S02-PLAN.md`
- Existing command/repo-policy/lifecycle code from M001 + M002/S01.

## Expected Output

- `tests/github/focused-command.test.ts` and `tests/integration/m002-s02-focused-rerun.test.ts` with clean red assertions.