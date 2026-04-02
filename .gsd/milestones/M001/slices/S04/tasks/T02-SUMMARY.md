---
id: T02
parent: S04
milestone: M001
provides:
  - Executable server start path, self-host packaging artifacts, and env-based runtime scaffolding.
key_files:
  - src/http/server.ts
  - package.json
  - .env.example
  - Dockerfile
  - docker-compose.yml
  - .dockerignore
  - tests/integration/s04-self-host-runtime.test.ts
key_decisions:
  - M001’s self-host proof should support one explicit Node/Docker env-file based path rather than a broader deployment matrix.
patterns_established:
  - Operational runtime proof exercises the real listening server and `/healthz`, while package/deployment artifacts remain thin wrappers over the existing composed runtime.
observability_surfaces:
  - `npm run start`
  - `/healthz`
  - `npm test -- tests/integration/s04-self-host-runtime.test.ts`
  - `.env.example`
duration: 15m
verification_result: passed
completed_at: 2026-04-02T12:15:00Z
blocker_discovered: false
---

# T02: Harden the executable server start path and self-host packaging

**Added the executable server start path, self-host packaging artifacts, and an operational runtime contract that exercises the real listener.**

## What Happened

- Added `dev`, `start`, and `verify:m001` package scripts scaffolding to support a real runtime path.
- Made `src/http/server.ts` executable directly so the composed server can be started outside the test harness.
- Added `.env.example` as the supported self-host env scaffold.
- Added a minimal `Dockerfile`, `docker-compose.yml`, and `.dockerignore` to define one supported self-host packaging path.
- Replaced the placeholder S04 integration assertion with a real runtime contract that starts the actual HTTP listener and checks `/healthz` over HTTP.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/integration/s04-self-host-runtime.test.ts`

This proves:

- the real server start path can boot successfully
- `/healthz` is reachable over HTTP from the listening server
- the repo now exposes package/deployment artifacts for one supported self-host path

## Diagnostics

Future agents can inspect T02 through:

- `npm run start`
- `/healthz`
- `.env.example`
- `tests/integration/s04-self-host-runtime.test.ts`

## Deviations

- Added the `verify:m001` script entry during T02 packaging so the final milestone proof command has a stable package surface before its implementation lands in T03.

## Known Issues

- `scripts/verify-m001.ts` still needs to be implemented for the final milestone proof.
- The manual self-host/final proof documentation still needs to be added in T04.

## Files Created/Modified

- `src/http/server.ts` — direct executable start path.
- `package.json` — start/dev/verify package wiring.
- `.env.example` — self-host env scaffold.
- `Dockerfile` — minimal containerized self-host path.
- `docker-compose.yml` — minimal compose-based self-host path.
- `.dockerignore` — Docker build hygiene.
- `tests/integration/s04-self-host-runtime.test.ts` — real listener/health operational contract.
