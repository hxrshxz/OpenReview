---
id: T04
parent: S04
milestone: M001
provides:
  - The final self-host/manual proof doc and milestone-close GSD artifact updates for M001.
key_files:
  - docs/uat/s04-self-host-and-final-proof.md
  - .gsd/milestones/M001/M001-ROADMAP.md
  - .gsd/PROJECT.md
  - .gsd/STATE.md
key_decisions:
  - M001 closes only after the documented self-host path, automated verify command, and operational inspection surfaces all agree on the assembled system state.
patterns_established:
  - Final slice closure updates the roadmap, project state, and milestone summary only after the full milestone verification set passes.
observability_surfaces:
  - `docs/uat/s04-self-host-and-final-proof.md`
  - `npm run verify:m001`
  - updated GSD state/project artifacts
duration: 10m
verification_result: passed
completed_at: 2026-04-02T12:36:00Z
blocker_discovered: false
---

# T04: Document the self-host path and final manual proof

**Documented the supported self-host path, closed S04, and updated the milestone/project artifacts after the full M001 proof passed.**

## What Happened

- Added `docs/uat/s04-self-host-and-final-proof.md` with the supported self-host flow and final manual proof checklist.
- Re-ran the full M001 verification set.
- Updated roadmap/project/state artifacts to reflect S04 and M001 completion.

## Verification

Passed:

- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts tests/integration/s04-self-host-runtime.test.ts`
- `npm run verify:m001`

## Diagnostics

Future agents can inspect the closed milestone through:

- `docs/uat/s04-self-host-and-final-proof.md`
- `npm run verify:m001`
- `.gsd/PROJECT.md`
- `.gsd/STATE.md`
- `.gsd/milestones/M001/M001-ROADMAP.md`

## Deviations

none

## Known Issues

- The manual self-host/sandbox proof remains a human follow-through step even though the automated local milestone proof is green.

## Files Created/Modified

- `docs/uat/s04-self-host-and-final-proof.md` — final self-host/manual proof doc.
- `.gsd/milestones/M001/M001-ROADMAP.md` — slice completion state.
- `.gsd/PROJECT.md` — updated current project state.
- `.gsd/STATE.md` — rolled forward to the next milestone planning state.
