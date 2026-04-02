---
estimated_steps: 5
estimated_files: 4
---

# T01: Add S04 runtime/deployment contracts and scaffolding

**Slice:** S04 — Self-host path and final integration proof
**Milestone:** M001

## Description

Bootstrap S04 with an explicit operational proof contract. This task adds the failing runtime/self-host integration test and the minimal config/package scaffolding so later tasks can turn the self-host path and final milestone proof green instead of guessing at what “operationally complete” means.

## Steps

1. Add `tests/integration/s04-self-host-runtime.test.ts` for start-path, `/healthz`, and inspection-surface expectations.
2. Add the smallest package/config scaffolding needed for S04 proof targets (`start`/verify placeholders or env example stubs as needed).
3. Ensure the new test executes cleanly under Vitest.
4. Confirm the remaining failure is about missing self-host/final-proof behavior, not import or runner noise.
5. Keep the existing S01–S03 slices green.

## Must-Haves

- [ ] The named S04 integration contract executes without bootstrap failures.
- [ ] Remaining failures localize the missing executable start/self-host proof behavior.

## Verification

- `npm test -- tests/integration/s04-self-host-runtime.test.ts` (expected red assertions only)
- `npm run typecheck`

## Observability Impact

- Signals added/changed: named operational contract for the self-host runtime path.
- How a future agent inspects this: run the targeted S04 integration test.
- Failure state exposed: missing start/health/self-host surfaces become explicit red assertions instead of informal TODOs.

## Inputs

- Existing runtime and inspection surfaces from S01–S03.
- `.gsd/milestones/M001/slices/S04/S04-PLAN.md`.

## Expected Output

- `tests/integration/s04-self-host-runtime.test.ts` and the minimal S04 scaffolding needed for clean red assertions.