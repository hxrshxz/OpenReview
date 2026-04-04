---
id: S03
parent: M003
milestone: M003
provides:
  - Separate liveness, readiness, and redacted config-inspection surfaces for the self-host runtime
  - A compose-based supported self-host path with restart-safe operational verification
  - Container-local config and run-state inspection commands usable from the built image
requires:
  - slice: S01
    provides: Stable multi-provider env/config contract and shared provider selection
affects:
  - S04
key_files:
  - src/http/app.ts
  - src/http/server.ts
  - src/http/runtime-inspection.ts
  - docker-compose.yml
  - scripts/inspect-config.ts
  - scripts/verify-m003-s03.ts
key_decisions:
  - The supported self-host boundary for M003 is one compose-based path.
  - Readiness and redacted config inspection are first-class operational surfaces, not implied by process liveness.
patterns_established:
  - Operational self-host proof requires both HTTP inspection endpoints and container-local inspection commands
  - Runtime metadata must be inspectable without exposing secrets or inactive-provider credentials
observability_surfaces:
  - /healthz
  - /readyz
  - /configz
  - npm run inspect:config
  - npm run inspect:runs
  - npm run verify:m003-s03
drill_down_paths: []
duration: 1h10m
verification_result: passed
completed_at: 2026-04-02T18:30:00Z
---

# S03: Self-host packaging and operational ergonomics

**OpenReview now has a supported compose-based self-host path with readiness, redacted config inspection, and restart-safe operational verification.**

## What Happened

S03 hardened the earlier minimal self-host path into one explicit support boundary: `docker compose up --build`. The runtime now exposes `/readyz` and `/configz` alongside `/healthz`, and container-local inspection is available through `inspect-config` and the already-existing `inspect-runs` flow.

To support those surfaces, the slice added runtime inspection summarization in `src/http/runtime-inspection.ts` and wired it through the HTTP app factory. The compose path was also tightened with dynamic env/data bindings, a health check, and container restart semantics aimed at truthful operational behavior rather than just process boot.

Finally, S03 added an operational integration test, a compose-based verify script, and a self-host UAT doc so future agents can prove the path without reverse-engineering container setup.

## Verification

- `npm test -- tests/integration/m003-s03-self-host-ops.test.ts`
- `npm run verify:m003-s03`
- `npm run typecheck`

## Requirements Advanced

- R010 — Hardened the self-host posture from a thin path into an operationally inspectable compose-based deployment.

## Requirements Validated

- none

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

none

## Known Limitations

- The compose path is now operationally credible, but final multi-provider deployment proof still depended on S04.
- `/configz` is intentionally runtime-focused and redacted; it is not a full admin surface.

## Follow-ups

- Reuse the new readiness/config inspection surfaces in S04’s final multi-provider deployment proof.

## Files Created/Modified

- `src/http/app.ts` — added `/readyz` and `/configz` route support.
- `src/http/server.ts` — wired runtime inspection into the assembled server.
- `src/http/runtime-inspection.ts` — added runtime config and readiness summaries.
- `docker-compose.yml` — hardened the compose path with dynamic bindings and health checks.
- `Dockerfile` — tightened runtime image preparation for self-host use.
- `scripts/inspect-config.ts` — added redacted local config inspection.
- `scripts/verify-m003-s03.ts` — added compose-based operational verification.
- `tests/integration/m003-s03-self-host-ops.test.ts` — added operational integration coverage.
- `docs/uat/m003-s03-self-host-ops.md` — documented the supported self-host path.

## Forward Intelligence

### What the next slice should know
- The cleanest final-assembly proof is to reuse `/readyz`, `/configz`, and the built-image inspection scripts instead of inventing new deployment-only diagnostics.

### What's fragile
- Rootless Docker environments may need explicit `DOCKER_HOST` handling during automated verification even though the runtime itself is fine once containers are up.

### Authoritative diagnostics
- `npm run verify:m003-s03` is the fastest trustworthy signal for self-host packaging regressions because it proves build, start, readiness, config inspection, and restart behavior together.

### What assumptions changed
- Process liveness alone was not enough for self-host proof; explicit readiness and redacted config inspection became necessary operational surfaces.
