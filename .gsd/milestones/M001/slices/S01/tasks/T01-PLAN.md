---
estimated_steps: 5
estimated_files: 8
---

# T01: Bootstrap the Node service and write failing slice tests

**Slice:** S01 — GitHub App review loop
**Milestone:** M001

## Description

Initialize a bootable Node 20 + TypeScript backend shell with a Fastify app factory, typed env loading, and an executable Vitest harness. The task must codify S01's target behavior as named failing tests before implementation begins, so later tasks turn an already-running red suite green instead of guessing at the contract.

## Steps

1. Add `package.json`, `tsconfig.json`, and `vitest.config.ts` with Node/TypeScript/Vitest scripts and the minimum dependencies for a Fastify-based backend.
2. Create `src/config/env.ts` and `src/http/app.ts` so the service can parse required env values, expose `/healthz`, and preserve raw request bodies for the future GitHub webhook route.
3. Add `tests/review/review-engine.test.ts`, `tests/github/webhook-handler.test.ts`, and `tests/integration/s01-review-loop.test.ts` with explicit assertions for the S01 contracts, failure visibility, and composed review-loop expectations.
4. Ensure the tests execute cleanly under Vitest, even though they should fail on unimplemented S01 behaviors rather than setup/runtime issues.
5. Add package scripts and any small bootstrap helpers needed so later tasks can run targeted suites and the eventual `verify:s01` command from a stable base.

## Must-Haves

- [ ] The repository can run the named S01 test files under Vitest, with failures limited to unimplemented slice behavior.
- [ ] A minimal app/env skeleton exists with a `/healthz` route and a raw-body-friendly request pipeline ready for webhook verification work.

## Verification

- `npm test -- tests/review/review-engine.test.ts tests/github/webhook-handler.test.ts tests/integration/s01-review-loop.test.ts` (expected to fail on missing S01 behavior, not on toolchain/bootstrap errors)
- Confirm the app-factory health check assertion passes in the test harness while the review-loop assertions remain red.

## Observability Impact

- Signals added/changed: deterministic config-validation errors and a `/healthz` readiness surface.
- How a future agent inspects this: run the Vitest files above or hit `/healthz` through the Fastify app factory.
- Failure state exposed: missing/invalid env handling becomes a stable startup/config error instead of an opaque boot failure.

## Inputs

- `.gsd/PROJECT.md` — confirms the repo is greenfield and the slice needs a backend shell from scratch.
- `.gsd/milestones/M001/slices/S01/S01-PLAN.md` — defines the named tests and bootstrap expectations this task must establish.

## Expected Output

- `package.json` — project scripts and runtime/test dependencies for the S01 backend.
- `src/http/app.ts` and initial `tests/*` files — a runnable service skeleton plus failing slice assertions that guide T02–T04.
