---
id: T04
parent: S03
milestone: M001
provides:
  - Automated local CLI parity proof and a truthful manual UAT path for staged/worktree/branch review modes.
key_files:
  - scripts/verify-s03.ts
  - docs/uat/s03-local-cli-review-parity.md
  - package.json
  - tests/cli/local-review-request.test.ts
  - tests/cli/output-renderer.test.ts
  - tests/integration/s03-cli-review.test.ts
key_decisions:
  - S03 parity proof should exercise the real CLI function across staged/worktree/branch modes using deterministic temporary git repos rather than ambient workspace state.
patterns_established:
  - Each local review mode is verified against a temporary real git repo and the shared CLI path, then documented with a matching manual proof flow.
observability_surfaces:
  - `npm run review:local -- --staged|--worktree|--branch <ref> --cwd <repo>`
  - `npm run verify:s03`
  - `docs/uat/s03-local-cli-review-parity.md`
duration: 10m
verification_result: passed
completed_at: 2026-04-02T11:55:00Z
blocker_discovered: false
---

# T04: Verify CLI parity and document local usage

**Closed S03 with automated local CLI parity verification and a manual UAT path for staged, worktree, and branch review modes.**

## What Happened

- Added `scripts/verify-s03.ts` to exercise the shared CLI review path across staged, worktree, and branch modes using deterministic temporary git repos.
- Added the `verify:s03` package script.
- Added `docs/uat/s03-local-cli-review-parity.md` with the manual local proof path.
- Verified the slice through typecheck, the S03 test suite, and the new verify script.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`
- `npm run verify:s03`

This proves:

- staged, worktree, and branch modes all execute successfully through the local CLI path
- repo policy is honored locally
- output rendering stays stable and inspectable

## Diagnostics

Future agents can inspect S03 through:

- `npm run verify:s03`
- `npm run review:local -- --staged|--worktree|--branch <ref> --cwd <repo>`
- `docs/uat/s03-local-cli-review-parity.md`

## Deviations

none

## Known Issues

- The manual UAT still needs to be run in a real local repo before claiming live non-fixture proof beyond automated local verification.
- M001 still requires S04 self-host/final integration proof.

## Files Created/Modified

- `scripts/verify-s03.ts` — automated local CLI parity proof.
- `docs/uat/s03-local-cli-review-parity.md` — manual local usage/UAT path.
- `package.json` — added the `verify:s03` script.
