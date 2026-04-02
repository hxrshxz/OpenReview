---
estimated_steps: 5
estimated_files: 5
---

# T03: Add the CLI entrypoint and shared local result renderer

**Slice:** S03 — Local CLI review parity
**Milestone:** M001

## Description

Make the local path user-facing. This task adds the minimal CLI command surface, reuses the shared review engine/provider path, renders local findings/diagnostics with stable semantics, and defines exit-code behavior.

## Steps

1. Implement a minimal argument parser for staged/worktree/branch review modes.
2. Implement a local result renderer that preserves the shared output vocabulary for success/partial/failure.
3. Wire the shared review engine/provider path into the CLI entrypoint.
4. Add package wiring so the CLI can be executed locally from the repo.
5. Green the renderer and integration tests.

## Must-Haves

- [ ] The CLI can execute the shared review engine locally for the supported diff modes.
- [ ] Local output and exit codes expose findings/diagnostics clearly and consistently.

## Verification

- `npm test -- tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`
- `npm run typecheck`

## Observability Impact

- Signals added/changed: local terminal output and exit-code semantics for success/partial/failure.
- How a future agent inspects this: run the CLI directly or via the integration tests.
- Failure state exposed: provider/config/degraded failures are visible in local output instead of hidden in exceptions only.

## Inputs

- Canonical local request builder from T02.
- Shared review engine/provider path from S01.

## Expected Output

- `src/cli/output-renderer.ts`, `src/cli/main.ts`, package wiring, and a truthfully executable local CLI path.