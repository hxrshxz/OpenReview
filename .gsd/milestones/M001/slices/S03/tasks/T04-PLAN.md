---
estimated_steps: 5
estimated_files: 4
---

# T04: Verify CLI parity and document local usage

**Slice:** S03 — Local CLI review parity
**Milestone:** M001

## Description

Close S03 by proving the local CLI path truthfully. This task adds the slice verify script, documents manual local proof, and confirms the staged/worktree/branch modes behave as the slice claims.

## Steps

1. Add `scripts/verify-s03.ts` for deterministic local CLI parity verification.
2. Add package wiring for the verify command.
3. Document manual local usage and proof in `docs/uat/s03-local-cli-review-parity.md`.
4. Run the composed CLI verification and integration checks.
5. Update the GSD artifacts to close S03 honestly.

## Must-Haves

- [ ] The CLI parity proof is automated locally.
- [ ] A truthful manual UAT path exists for staged, worktree, and branch review modes.

## Verification

- `npm test -- tests/integration/s03-cli-review.test.ts && npm run verify:s03`
- `npm run typecheck`

## Observability Impact

- Signals added/changed: deterministic S03 verify output and documented manual proof steps.
- How a future agent inspects this: `npm run verify:s03` and the UAT doc.
- Failure state exposed: local CLI parity regressions surface in one verify command instead of being inferred manually.

## Inputs

- Completed local request builder and CLI entrypoint from T02/T03.
- Existing verify/UAT patterns from S01/S02.

## Expected Output

- `scripts/verify-s03.ts`, `docs/uat/s03-local-cli-review-parity.md`, and updated package scripts for truthful S03 proof.