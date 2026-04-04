# S03: Self-host packaging and operational ergonomics

**Goal:** Harden one clearly supported compose-based self-host path with readiness, redacted config inspection, and repeatable operational verification.
**Demo:** A self-host operator can build and start OpenReview with `docker compose up --build`, verify `/healthz` and `/readyz`, inspect redacted runtime/provider config, restart the stack, and confirm persisted run state remains inspectable.

## Must-Haves

- `docker compose up --build` is the clearly supported self-host/install/start surface for this slice. (R010)
- The runtime exposes separate liveness, readiness, and safe config-inspection surfaces. (R010)
- Operational verification proves container build/start/restart and inspection behavior without requiring live external providers. (R010)

## Proof Level

- This slice proves: operational
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/integration/m003-s03-self-host-ops.test.ts`
- `npm run verify:m003-s03` — builds/starts the compose stack, checks health/readiness/config inspection, exercises restart behavior, and confirms persisted state inspection remains available.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: structured startup and review-run logs remain unchanged; readiness/config surfaces add explicit self-host state inspection.
- Inspection surfaces: `/healthz`, `/readyz`, redacted config inspection endpoint or command, `npm run inspect:runs`, and `npm run verify:m003-s03`.
- Failure visibility: missing config or unavailable runtime dependencies fail readiness explicitly instead of leaving only opaque startup symptoms.
- Redaction constraints: no secrets, private keys, API tokens, or raw provider credentials may appear in any config inspection surface.

## Integration Closure

- Upstream surfaces consumed: multi-provider env parsing, provider factory, Dockerfile/compose packaging, existing `/healthz`, and `inspect:runs`.
- New wiring introduced in this slice: readiness/config inspection routes or scripts plus compose-oriented verification coverage.
- What remains before the milestone is truly usable end-to-end: final M003/S04 assembly proof across multi-provider self-host behavior.

## Tasks

- [x] **T01: Add failing operational contracts for readiness and config inspection** `est:45m`
  - Why: S03 needs explicit proof targets for self-host operability before packaging changes land.
  - Files: `tests/integration/m003-s03-self-host-ops.test.ts`, `tests/support/env.ts`
  - Do: Add failing operational tests covering readiness semantics, redacted config inspection, and the supported compose/runtime surface assumptions.
  - Verify: `npm test -- tests/integration/m003-s03-self-host-ops.test.ts`
  - Done when: The test failures localize missing readiness/config inspection behavior rather than unrelated runtime issues.
- [x] **T02: Implement readiness and redacted config inspection surfaces plus packaging hardening** `est:1h30m`
  - Why: The slice promise is operational credibility, not just another verify script.
  - Files: `src/http/app.ts`, `src/http/server.ts`, `Dockerfile`, `docker-compose.yml`, `scripts/inspect-config.ts`
  - Do: Add `/readyz` and a safe config inspection surface, expose the runtime metadata they need, and tighten the compose-based packaging path without expanding to multiple deployment targets.
  - Verify: `npm test -- tests/integration/m003-s03-self-host-ops.test.ts && npm run typecheck`
  - Done when: The compose path exposes truthful liveness/readiness/config signals and the surfaces remain redacted.
- [x] **T03: Add the compose-based operational verify flow and self-host UAT doc** `est:45m`
  - Why: Future agents and users need one supported operational proof path they can rerun exactly.
  - Files: `scripts/verify-m003-s03.ts`, `package.json`, `docs/uat/m003-s03-self-host-ops.md`
  - Do: Add the slice-level verify script and UAT doc covering container build/start/restart, health/readiness/config inspection, and persisted state checks.
  - Verify: `npm run verify:m003-s03`
  - Done when: The supported self-host path can be proven from one command and one concise manual path.

## Files Likely Touched

- `src/http/app.ts`
- `src/http/server.ts`
- `Dockerfile`
- `docker-compose.yml`
- `scripts/inspect-config.ts`
- `scripts/verify-m003-s03.ts`
- `tests/integration/m003-s03-self-host-ops.test.ts`
- `docs/uat/m003-s03-self-host-ops.md`
- `package.json`
