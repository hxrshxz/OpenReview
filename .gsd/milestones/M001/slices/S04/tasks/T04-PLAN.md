---
estimated_steps: 4
estimated_files: 4
---

# T04: Document the self-host path and final manual proof

**Slice:** S04 — Self-host path and final integration proof
**Milestone:** M001

## Description

Close the milestone honestly by documenting the supported self-host path and the final integrated proof checklist, then updating the project/milestone state artifacts.

## Steps

1. Add the final self-host/manual proof doc.
2. Re-run the full M001 verification set.
3. Update roadmap/state/project artifacts for milestone closure.
4. Record any final milestone decision or summary needed for downstream work.

## Must-Haves

- [ ] A future agent or user can follow the self-host/final proof doc without reading backend code.
- [ ] M001 is closed in the GSD artifacts only after the proof surfaces pass.

## Verification

- `npm run verify:m001`
- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts tests/integration/s04-self-host-runtime.test.ts`

## Observability Impact

- Signals added/changed: final milestone proof/doc surfaces.
- How a future agent inspects this: UAT doc + verify command + updated GSD state.
- Failure state exposed: milestone-close regressions remain explicit in the full verification set.

## Inputs

- S04/T02 runtime start path.
- S04/T03 final milestone verify flow.

## Expected Output

- `docs/uat/s04-self-host-and-final-proof.md` and updated milestone/project state artifacts proving M001 closure.