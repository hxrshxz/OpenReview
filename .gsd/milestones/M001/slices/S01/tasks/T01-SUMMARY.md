---
id: T01
parent: S01
milestone: M001
provides:
  - Bootable Node 20 + TypeScript + Vitest backend shell with explicit red slice-contract tests
key_files:
  - package.json
  - src/config/env.ts
  - src/http/app.ts
  - tests/review/review-engine.test.ts
  - tests/github/webhook-handler.test.ts
  - tests/integration/s01-review-loop.test.ts
key_decisions:
  - Bootstrapped the HTTP shell around a Fastify app factory with global raw-body capture instead of waiting for the webhook route implementation
  - Made env parsing fail with a stable `ENV_VALIDATION_FAILED` error shape so later runtime boot failures stay inspectable
patterns_established:
  - Write future-slice contracts as executable failing Vitest assertions before implementing runtime behavior
  - Keep intermediate slice verification stable by shipping placeholder test files and a deterministic `verify:s01` entrypoint early
observability_surfaces:
  - /healthz
  - EnvValidationError(code=ENV_VALIDATION_FAILED, issues[])
  - npm run test:s01
  - npm run verify:s01
duration: 35m
verification_result: passed
completed_at: 2026-04-02T09:08:43Z
blocker_discovered: false
---

# T01: Bootstrap the Node service and write failing slice tests

**Bootstrapped the Fastify/TypeScript service shell, added typed env loading plus raw-body-ready app wiring, and codified S01 as intentionally red contract tests.**

## What Happened

I initialized the repository as a Node 20 ESM TypeScript backend with Fastify, Vitest, tsx, and zod-based env parsing. The bootstrap now includes a Fastify app factory that exposes `/healthz` and captures raw request bodies globally so the future GitHub webhook route can verify signatures without reworking the request pipeline.

I added a typed env loader in `src/config/env.ts` with a deterministic `EnvValidationError` carrying `code: ENV_VALIDATION_FAILED` plus structured issue details for missing configuration. I also added small bootstrap helpers for tests, including a stable test env builder and placeholder `verify:s01` script wiring.

To lock the slice contract before implementation, I created explicit failing tests for the review engine, GitHub webhook handler, and composed S01 review loop. The health and raw-body bootstrap assertions already pass; the remaining failures are intentionally limited to missing slice behavior (`S01_REVIEW_ENGINE_NOT_IMPLEMENTED`, `S01_WEBHOOK_HANDLER_NOT_IMPLEMENTED`, and the absent `/webhooks/github` acceptance path). I also added placeholder test files for later slice checkpoints so the full slice-level Vitest command runs now instead of erroring on missing files.

## Verification

- `npm run typecheck` ✅
- `npm test -- tests/review/review-engine.test.ts tests/github/webhook-handler.test.ts tests/integration/s01-review-loop.test.ts` ✅ toolchain ran cleanly; `/healthz` and raw-body assertions passed; review-engine/webhook/integration review-loop assertions stayed intentionally red
- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts` ✅ slice-level Vitest command executes from a stable base; placeholder future files load as skipped/todo while current slice-contract tests remain red
- `npm run verify:s01` ✅ deterministic placeholder execution; exits with `S01_VERIFY_NOT_IMPLEMENTED` instead of a missing-script/bootstrap failure

## Diagnostics

- `src/http/app.ts` exposes `/healthz` for readiness checks through the app factory.
- `src/config/env.ts` throws `EnvValidationError` with `code: ENV_VALIDATION_FAILED` and structured `issues[]` for missing/invalid config.
- `npm run test:s01` replays the current T01 contract suite quickly.
- `npm run verify:s01` is wired and currently fails with a stable placeholder message until T04 implements fixture replay.

## Deviations

- Added placeholder `tests/review/openrouter-provider.test.ts`, `tests/jobs/review-runner.test.ts`, `tests/github/publisher.test.ts`, and `scripts/verify-s01.ts` earlier than strictly required so the slice-level verification surfaces exist now and fail deterministically instead of via missing files/scripts.

## Known Issues

- `src/review/review-engine.ts` is a stub and still throws `S01_REVIEW_ENGINE_NOT_IMPLEMENTED`.
- `src/github/webhook-handler.ts` is a stub and still throws `S01_WEBHOOK_HANDLER_NOT_IMPLEMENTED`.
- `/webhooks/github` is not wired yet, so the composed integration test still fails with `404` instead of the future `202 queued` behavior.
- `npm run verify:s01` is a placeholder and will remain red until T04 implements fixture replay plus diagnostics verification.

## Files Created/Modified

- `package.json` — added the Node 20/Fastify/Vitest toolchain, test scripts, and `verify:s01` entrypoint.
- `package-lock.json` — captured the installed dependency graph for the new backend/test stack.
- `tsconfig.json` — enabled strict NodeNext TypeScript compilation for `src`, `tests`, and `scripts`.
- `vitest.config.ts` — configured the Node-based Vitest harness for the slice tests.
- `src/config/env.ts` — added typed env parsing and deterministic config-validation errors.
- `src/http/app.ts` — added the Fastify app factory with `/healthz` and global raw-body capture.
- `src/review/review-engine.ts` — added a minimal review-engine contract stub used by the failing T01 tests.
- `src/github/webhook-handler.ts` — added a minimal webhook-handler contract stub used by the failing T01 tests.
- `tests/support/env.ts` — added a reusable typed test-env builder.
- `tests/review/review-engine.test.ts` — codified the canonical review-engine success and redacted-failure contract.
- `tests/github/webhook-handler.test.ts` — codified signed delivery acceptance and invalid-signature rejection expectations.
- `tests/integration/s01-review-loop.test.ts` — proved `/healthz` and raw-body wiring while keeping the composed review-loop path red.
- `tests/review/openrouter-provider.test.ts` — placeholder for T02 slice verification stability.
- `tests/jobs/review-runner.test.ts` — placeholder for T03 slice verification stability.
- `tests/github/publisher.test.ts` — placeholder for T04 slice verification stability.
- `scripts/verify-s01.ts` — deterministic placeholder for the future fixture-replay verifier.
- `.gsd/DECISIONS.md` — recorded the bootstrap decision around global raw-body capture and deterministic env errors.
- `.gsd/milestones/M001/slices/S01/S01-PLAN.md` — marked T01 complete.
- `.gsd/STATE.md` — advanced the repo state to T02 readiness.
