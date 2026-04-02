---
id: T03
parent: S04
milestone: M001
provides:
  - The final integrated M001 proof command that exercises the hosted runtime, persisted inspection surfaces, and local CLI path together.
key_files:
  - scripts/verify-m001.ts
  - package.json
  - scripts/inspect-runs.ts
key_decisions:
  - The final milestone proof should start the real HTTP server, deliver a signed webhook over HTTP, inspect persisted state, and run the local CLI path in one command.
patterns_established:
  - Final milestone verification composes the real operational entrypoints together instead of only chaining slice-local in-memory proofs.
observability_surfaces:
  - `npm run verify:m001`
  - `/healthz`
  - `npm run inspect:runs`
duration: 15m
verification_result: passed
completed_at: 2026-04-02T12:35:00Z
blocker_discovered: false
---

# T03: Add the final integrated milestone verify flow

**Added the final M001 verify command that proves the hosted runtime, persisted inspection surfaces, and local CLI path together.**

## What Happened

- Added `scripts/verify-m001.ts`.
- The script starts the real HTTP server on a test port, checks `/healthz`, delivers a signed webhook over HTTP, inspects persisted state through `inspect-runs`, and runs the local CLI path from the assembled system.
- Reused the same injected GitHub/provider adapters pattern from earlier verify scripts while upgrading the final proof to a real listening server and persisted SQLite file.

## Verification

Passed:

- `npm run typecheck`
- `npm run verify:m001`

## Diagnostics

Future agents can inspect the final M001 proof surface with:

- `npm run verify:m001`
- `npm run inspect:runs`
- `/healthz`

## Deviations

none

## Known Issues

- Manual S04 UAT still needs to be followed against a real self-host setup and sandbox integration before claiming live non-fixture proof beyond local automated verification.

## Files Created/Modified

- `scripts/verify-m001.ts` — final milestone proof command.
- `package.json` — wired `verify:m001`.
- `scripts/inspect-runs.ts` — consumed by the final proof flow.
