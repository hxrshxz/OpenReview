# S04 Research — Self-host path and final integration proof

**Milestone:** M001  
**Slice:** S04 — Self-host path and final integration proof  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Close M001 by making OpenReview operationally real:

- expose a truthfully startable self-host runtime path
- keep health and inspection surfaces available without reading backend code
- prove the assembled GitHub + CLI system works through one documented local deployment flow

## Requirements this slice owns

Primary ownership for this research:

- **R009 — Visible failure and partial-failure reporting**
- **R010 — Hybrid OSS and self-host posture**

This slice also closes the milestone-wide integration and operational proof across the S01–S03 surfaces.

---

## Executive recommendation

S04 should stay intentionally small and operational:

1. **Package the current runtime as a self-hostable start path** with a real `start` command, executable server entrypoint, `.env.example`, and a documented supported deployment shape.
2. **Add or harden operational surfaces** that a future agent can use without reading code: `/healthz`, `inspect:runs`, verify scripts, structured logs, and explicit startup/config failure behavior.
3. **Prove the full M001 loop in one verify script** that starts the real HTTP server, exercises a signed webhook over HTTP, confirms persisted/public inspection state, and also exercises the local CLI path.
4. **Document the self-host + final integration proof honestly** in a manual UAT/self-host document.

The repo already has most of the runtime internals:

- executable backend composition in `src/http/server.ts`
- `/healthz`
- `inspect:runs`
- `verify:s01`, `verify:s02`, `verify:s03`
- local CLI path

The missing work is the operational wrapper and the final end-to-end proof surface.

---

## Key findings

### 1) The runtime is feature-complete enough for a self-host path; it lacks packaging and startup polish

What already exists:

- `buildServerRuntime()` and `startServer()`
- env parsing
- Fastify app factory + webhook route
- SQLite-backed inspection surface
- local CLI path

What is still missing for a truthful self-host story:

- executable server entrypoint behavior when `src/http/server.ts` is run directly
- package scripts for `start` / possibly `dev`
- `.env.example`
- deployment artifact(s), most likely a minimal Dockerfile and compose file
- one integrated verify command for the milestone

### 2) S04 should not invent a deployment platform matrix

The slice only needs **one supported self-host path**, not multiple half-supported ones.

Lowest-risk supported path:

- Node 20
- env-file based config
- SQLite file on disk
- `npm run build && npm run start` as the canonical runtime path
- optional Dockerfile/docker-compose as the self-host packaging proof

This satisfies R010 without exploding scope into multi-platform operations work.

### 3) The final proof should use the real HTTP listener, not only `app.inject()`

Earlier slices proved behavior using composed runtime functions. S04 should elevate that to a real local process/server proof.

Recommended S04 verify behavior:

- start the real HTTP server on a test port
- call `/healthz` over HTTP
- POST a signed webhook over HTTP
- inspect persisted run/publication state
- run the local CLI review path
- assert that both the hosted and local entrypoints work in one script

### 4) Inspection surfaces are already good; S04 should consolidate them

The repo already has:

- `/healthz`
- `npm run inspect:runs`
- `verify:s01`, `verify:s02`, `verify:s03`
- structured JSON logs

S04 should add one top-level integration proof command rather than inventing new debugging surfaces.

### 5) The final slice should avoid large code-path rewrites

The biggest S04 risk is destabilizing the now-working S01–S03 slices while trying to improve deployment ergonomics.

Lowest-thrash order:

1. executable server start path + scripts
2. env/deployment artifacts (`.env.example`, Dockerfile, compose, ignore files as needed)
3. final integrated verify script
4. self-host/final UAT docs

---

## Existing code and patterns

- `src/http/server.ts` — current runtime composition and the main operational entrypoint to harden.
- `src/http/app.ts` — already exposes `/healthz` and the webhook route.
- `scripts/inspect-runs.ts` — current persisted-state inspection surface.
- `scripts/verify-s01.ts`, `scripts/verify-s02.ts`, `scripts/verify-s03.ts` — existing verify-script pattern to extend into a final milestone proof.
- `src/observability/logger.ts` — structured logs already exist and should be preserved.
- `docs/uat/*` — current slice-level UAT docs already set the style for truthful proof instructions.

## Constraints

- Preserve the working S01–S03 behavior while adding operational packaging.
- Support one clear self-host path; avoid pretending to support a wider matrix.
- Keep secret handling env-based and redacted.

## Common pitfalls

- **Adding deployment artifacts without proving them** — S04 must include an executable verification path, not only docs.
- **Relying only on `app.inject()` in the final proof** — use a real listening HTTP server for the final integrated verify.
- **Expanding into infrastructure sprawl** — one supported path is enough for M001.
- **Forgetting the CLI in the final milestone proof** — M001 only closes when both hosted and local entrypoints are proven.

## Open risks

- The final integrated verify may reveal hidden assumptions between the HTTP server start path and the existing app/runtime composition.
- Build/start scripts may surface Node/tsconfig packaging issues that were masked while using only `tsx` or test imports.

## Skills discovered

| Technology | Skill | Status |
|------------|-------|--------|
| Node/TypeScript backend operations | built-in scout / researcher / worker agents | available |
| Container/deployment specialization | none project-specific | none found |

## Sources

- Current runtime, scripts, and UAT docs under `src/http/*`, `scripts/*`, and `docs/uat/*`
- Milestone/requirement ownership from `.gsd/REQUIREMENTS.md`, `.gsd/milestones/M001/M001-ROADMAP.md`, `.gsd/DECISIONS.md`
- Parallel S04 research pass from scout/researcher/worker subagents executed on 2026-04-02
