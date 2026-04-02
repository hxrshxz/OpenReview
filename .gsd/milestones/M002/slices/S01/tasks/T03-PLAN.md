---
estimated_steps: 4
estimated_files: 3
---

# T03: Add slice verify flow and sandbox proof

**Slice:** S01 — Review publication lifecycle and duplicate suppression
**Milestone:** M002

## Description

Close the slice by proving the repeated-review lifecycle through one automated verify command and one truthful sandbox UAT doc.

## Steps

1. Add `scripts/verify-m002-s01.ts`.
2. Add the package script wiring.
3. Add `docs/uat/m002-s01-review-lifecycle.md`.
4. Run the slice verification set and close the artifacts.

## Must-Haves

- [ ] Repeated publication lifecycle reconciliation is proven through one command.
- [ ] A future agent can follow the sandbox proof doc without reading backend code.

## Verification

- `npm run verify:m002-s01`
- `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts`

## Observability Impact

- Signals added/changed: one dedicated slice verify command and documented lifecycle proof path.
- How a future agent inspects this: `npm run verify:m002-s01` and the UAT doc.
- Failure state exposed: lifecycle regressions surface through one deterministic command.

## Inputs

- Completed lifecycle reconciliation behavior from T02.
- Existing verify/UAT patterns from M001.

## Expected Output

- `scripts/verify-m002-s01.ts`, `docs/uat/m002-s01-review-lifecycle.md`, and the final slice-close proof surfaces.