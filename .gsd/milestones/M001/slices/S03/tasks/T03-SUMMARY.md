---
id: T03
parent: S03
milestone: M001
provides:
  - A real local CLI entrypoint, shared local result renderer, and package wiring for local review execution.
key_files:
  - src/cli/command.ts
  - src/cli/main.ts
  - src/cli/output-renderer.ts
  - package.json
  - tests/cli/output-renderer.test.ts
  - tests/integration/s03-cli-review.test.ts
key_decisions:
  - The local CLI should stay a thin entrypoint over the existing review engine/provider path, with only minimal argument parsing and terminal rendering logic at the boundary.
patterns_established:
  - Parse CLI args into a small normalized target shape, build the canonical local request, invoke the shared review engine, then render the shared result semantics for terminal use.
observability_surfaces:
  - `npm run review:local -- --staged --cwd <repo>`
  - `npm test -- tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`
  - `npm run typecheck`
duration: 10m
verification_result: passed
completed_at: 2026-04-02T11:50:00Z
blocker_discovered: false
---

# T03: Add the CLI entrypoint and shared local result renderer

**Added the real local CLI entrypoint, terminal renderer, and package wiring for the shared review engine path.**

## What Happened

- Added `src/cli/command.ts` to normalize the minimal local CLI arg surface (`--staged`, `--worktree`, `--branch <ref>`, `--cwd <path>`).
- Hardened `src/cli/main.ts` into a real executable local entrypoint: parse args, build the local review request, invoke the shared review engine/provider path, render output, and set exit codes.
- Implemented the terminal output renderer in `src/cli/output-renderer.ts` with the same semantic vocabulary as the GitHub path: status, summary, findings, and diagnostics.
- Added the `review:local` package script so the CLI can be executed directly from the repo.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`

This verifies:

- terminal output contains the expected shared review semantics
- the local CLI entrypoint can run against a fixture repo and a shared review-engine stub
- the repo now exposes an actual local CLI script surface

## Diagnostics

Future agents can inspect T03 through:

- `npm run review:local -- --staged --cwd <repo>`
- `tests/integration/s03-cli-review.test.ts`
- `tests/cli/output-renderer.test.ts`

## Deviations

none

## Known Issues

- S03 still needs the explicit verify script and local UAT documentation before the slice can be closed honestly.

## Files Created/Modified

- `src/cli/command.ts` — minimal CLI argument parser.
- `src/cli/main.ts` — executable CLI entrypoint.
- `src/cli/output-renderer.ts` — terminal renderer for local review results.
- `package.json` — added the `review:local` script.
- `tests/cli/output-renderer.test.ts` — renderer coverage.
- `tests/integration/s03-cli-review.test.ts` — CLI entrypoint integration coverage.
