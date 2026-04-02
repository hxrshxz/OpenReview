---
estimated_steps: 4
estimated_files: 2
---

# T01: Add repeated-flow trust contracts and scaffolding

**Slice:** S03 — Repeated-flow diagnostics and trust proof
**Milestone:** M002

## Description

Bootstrap the final M002 slice with an explicit repeated-flow trust contract. This task adds the composed integration assertion for success/partial/failure behavior on one PR lifecycle and keeps failures localized to missing diagnostics/trust behavior.

## Steps

1. Add `tests/integration/m002-s03-repeated-trust.test.ts`.
2. Reuse the current runtime/publisher/store seams rather than inventing a new proof harness.
3. Ensure the test executes cleanly without setup noise.
4. Keep failures localized to missing repeated-flow diagnostics behavior.

## Must-Haves

- [ ] The repeated-flow trust contract executes cleanly.
- [ ] Remaining failures describe missing trust/diagnostics behavior rather than setup errors.

## Verification

- `npm test -- tests/integration/m002-s03-repeated-trust.test.ts` (expected red assertions only)
- `npm run typecheck`

## Observability Impact

- Signals added/changed: one named repeated-flow trust contract.
- How a future agent inspects this: run the targeted M002/S03 integration test.
- Failure state exposed: missing repeated-flow trust/diagnostics behavior becomes explicit in test output.

## Inputs

- `.gsd/milestones/M002/slices/S03/S03-PLAN.md`
- Existing M001/M002 runtime, store, publisher, and verify patterns.

## Expected Output

- `tests/integration/m002-s03-repeated-trust.test.ts` with clean red assertions.