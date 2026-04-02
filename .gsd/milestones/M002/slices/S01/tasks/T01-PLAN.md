---
estimated_steps: 5
estimated_files: 4
---

# T01: Add M002/S01 lifecycle contracts and scaffolding

**Slice:** S01 — Review publication lifecycle and duplicate suppression
**Milestone:** M002

## Description

Bootstrap the first M002 slice with explicit repeated-review lifecycle contracts. This task adds the failing tests for publication reconciliation and the smallest scaffolding needed so the suite fails on missing lifecycle behavior instead of import/setup noise.

## Steps

1. Add `tests/github/review-lifecycle.test.ts`.
2. Add `tests/integration/m002-s01-review-lifecycle.test.ts`.
3. Add the smallest scaffolding needed for lifecycle/reconciliation assertions to execute cleanly.
4. Run the new lifecycle suite and confirm failures are about missing reconciliation behavior.
5. Keep the full M001 verification surface green.

## Must-Haves

- [ ] The new lifecycle contract tests execute without bootstrap noise.
- [ ] Remaining failures describe missing reconciliation behavior rather than setup/runtime errors.

## Verification

- `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts` (expected red assertions only)
- `npm run typecheck`

## Observability Impact

- Signals added/changed: named lifecycle reconciliation contracts.
- How a future agent inspects this: run the targeted M002/S01 test files.
- Failure state exposed: repeated-review lifecycle gaps become explicit red assertions.

## Inputs

- `.gsd/milestones/M002/slices/S01/S01-PLAN.md`
- Existing publisher/store/runtime behavior from completed M001.

## Expected Output

- `tests/github/review-lifecycle.test.ts`, `tests/integration/m002-s01-review-lifecycle.test.ts`, and any tiny scaffolding needed for clean red assertions.