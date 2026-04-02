---
estimated_steps: 5
estimated_files: 3
---

# T03: Add the final integrated milestone verify flow

**Slice:** S04 — Self-host path and final integration proof
**Milestone:** M001

## Description

Add the final milestone proof command that exercises the assembled hosted and local entrypoints together. This task implements `verify:m001` so the milestone can be proven without manually reproducing every slice proof separately.

## Steps

1. Add `scripts/verify-m001.ts`.
2. Start the real HTTP server from the composed runtime on a test port.
3. Exercise `/healthz` and a signed webhook over real HTTP.
4. Inspect persisted run/publication state.
5. Exercise the local CLI path from the same assembled system.

## Must-Haves

- [ ] `verify:m001` proves both hosted and local entrypoints in one command.
- [ ] The command uses the real server listener and inspection surfaces, not only in-memory test helpers.

## Verification

- `npm run verify:m001`
- `npm run typecheck`

## Observability Impact

- Signals added/changed: one top-level milestone proof command.
- How a future agent inspects this: `npm run verify:m001`.
- Failure state exposed: milestone-wide integration regressions surface through one deterministic command.

## Inputs

- Existing verify scripts from S01–S03.
- Executable runtime/start path from S04/T02.

## Expected Output

- `scripts/verify-m001.ts` and a green final milestone verification command.