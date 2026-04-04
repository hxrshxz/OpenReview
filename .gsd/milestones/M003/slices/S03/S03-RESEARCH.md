# S03 Research — Self-host packaging and operational ergonomics

**Milestone:** M003  
**Slice:** S03 — Self-host packaging and operational ergonomics  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Turn the existing thin self-host path into one clearly supported, operationally credible containerized deployment with explicit readiness and config-inspection surfaces.

## Executive recommendation

Treat **`docker compose up --build`** as the one supported self-host boundary for S03.

The project already has a real Dockerfile, a compose file, `/healthz`, and `inspect:runs`, but the path is still too thin to be supportable: there is no readiness surface, no safe config inspection surface, and no slice-specific operational proof that install/start/restart behavior is solid. S03 should harden that one compose-based path rather than attempting multiple deployment targets.

The highest-leverage additions are:

- a readiness endpoint that proves config + storage + runtime wiring are actually ready, not just that the HTTP process booted
- a redacted config inspection surface for provider/runtime selection
- a compose-oriented verify/UAT path that proves container build/start/restart and the inspection surfaces together

## Key findings

- `Dockerfile` and `docker-compose.yml` already give OpenReview a real container path, so S03 can harden instead of inventing packaging from scratch.
- `src/http/app.ts` exposes `/healthz` but nothing richer; there is no separate readiness or config-inspection endpoint yet.
- `scripts/inspect-runs.ts` provides strong persisted-state inspection once the service has run, but there is no equivalent surface for “is this deployment configured and ready right now?”
- `docs/uat/s04-self-host-and-final-proof.md` still describes the old M001 support boundary and should inform, not define, the new M003 self-host support path.

## Existing code and patterns

- `Dockerfile` — existing multi-stage image build to extend rather than replace.
- `docker-compose.yml` — existing compose path that should become the supported operational entrypoint.
- `src/http/app.ts` — current `/healthz` shell and the natural place to add `/readyz` and a safe inspection route.
- `src/http/server.ts` — runtime composition seam that can expose provider/config/runtime metadata safely.
- `scripts/inspect-runs.ts` — existing local inspection pattern to complement with config/readiness visibility.
- `docs/uat/s04-self-host-and-final-proof.md` — prior self-host proof that shows where current operational expectations already exist.

## Constraints

- Support exactly one self-host path in S03; do not expand into a deployment matrix.
- Config inspection must be redacted and must never expose secrets, private keys, or raw tokens.
- Readiness should reflect actual runtime dependencies available to the app, not just HTTP liveness.
- The self-host hardening work must not fork behavior by provider now that multi-provider support exists.

## Common pitfalls

- Treating `/healthz` as sufficient operational proof even though it does not prove config or storage readiness.
- Adding a config-inspection endpoint that leaks sensitive values instead of only exposing selected provider/runtime metadata and redacted statuses.
- Blessing both `npm run start` and compose as equal supported paths for S03, which weakens the support boundary.
- Overbuilding deployment features (reverse proxies, orchestration, dashboards) instead of tightening the one promised path.

## Open risks

- If readiness checks open the database or other resources incorrectly, they can create misleading “ready” responses or side effects.
- Docker/compose verification can become flaky if the proof depends on external provider APIs instead of local fixture-driven runtime checks.

## Sources

- Current packaging/runtime files: `Dockerfile`, `docker-compose.yml`, `src/http/app.ts`, `src/http/server.ts`, `scripts/inspect-runs.ts`, and `docs/uat/s04-self-host-and-final-proof.md`.
- Parallel scout/worker subagent passes run on 2026-04-02 against the repository after M003/S02 completion.
