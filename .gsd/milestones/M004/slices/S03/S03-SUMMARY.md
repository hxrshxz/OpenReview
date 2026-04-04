---
id: S03
parent: M004
milestone: M004
provides:
  - A read-only admin dashboard on the shared runtime
  - A shared runtime/run overview snapshot reusable by HTML, JSON, and script inspection
  - Operator-visible memory hit/miss/stale state on the new product surface
requires:
  - slice: S01
    provides: Repo-memory artifact attached to shared review requests
  - slice: S02
    provides: Deterministic retrieval diagnostics and usefulness proof
affects:
  - S04
key_files:
  - src/http/admin-dashboard.ts
  - src/http/runtime-inspection.ts
  - src/http/server.ts
  - scripts/inspect-runs.ts
  - tests/integration/m004-s03-admin-dashboard.test.ts
  - scripts/verify-m004-s03.ts
key_decisions:
  - The first new expansion surface is a read-only admin dashboard on the existing runtime.
  - The dashboard must consume the same bounded inspection data as scripts and status endpoints.
patterns_established:
  - Shared overview snapshots for HTML + JSON + script inspection
  - Server-rendered operator surfaces before any separate frontend app
observability_surfaces:
  - /admin
  - /admin/api/overview
  - /readyz
  - /configz
  - npm run inspect:runs
  - npm run verify:m004-s03
drill_down_paths: []
duration: 1h
verification_result: passed
completed_at: 2026-04-03T01:24:00Z
---

# S03: Shared-runtime admin dashboard

**OpenReview now exposes a small read-only admin dashboard on the shared runtime, showing runtime status, recent review outcomes, and memory hit/miss/stale diagnostics.**

## What Happened

S03 added one new product surface without fragmenting the system: a server-rendered `/admin` page plus a structured `/admin/api/overview` endpoint. Both are powered by a shared overview snapshot derived from the same runtime/config and persisted review-run state already used elsewhere.

The snapshot builder lives in `runtime-inspection.ts`, and `inspect-runs` now includes aligned run summaries as well. That keeps operator-facing HTML, JSON, and script surfaces close to one truth instead of diverging into per-surface formatting logic.

The dashboard intentionally stays small and read-only. It focuses on what an operator needs quickly: runtime readiness, provider/model identity, recent run state, failure codes, and repo-memory selection state.

## Verification

- `npm test -- tests/integration/m004-s03-admin-dashboard.test.ts`
- `npm run verify:m004-s03`
- `npm run typecheck`

## Requirements Advanced

- R022 — Added the first new operator-facing product surface as a shared-runtime admin/dashboard view.
- R020 — Exposed memory hit/miss/stale diagnostics through a user-visible runtime surface.

## Requirements Validated

- none

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

none

## Known Limitations

- The dashboard is intentionally read-only and unauthenticated; it is a local/self-host operator surface, not a full multi-tenant admin console.
- It summarizes recent runs and memory diagnostics, not full prompts or raw diffs.

## Follow-ups

- Use the dashboard surface in S04’s final integrated expansion proof alongside hosted review and CLI parity.

## Files Created/Modified

- `src/http/admin-dashboard.ts` — added the HTML and JSON dashboard routes.
- `src/http/runtime-inspection.ts` — added shared overview snapshot and recent-run summaries.
- `src/http/server.ts` — registered the new dashboard routes on the shared runtime.
- `scripts/inspect-runs.ts` — added aligned run summaries alongside raw persisted state.
- `tests/integration/m004-s03-admin-dashboard.test.ts` — added dashboard integration coverage.
- `scripts/verify-m004-s03.ts` — added slice-level dashboard verification.
- `docs/uat/m004-s03-admin-dashboard.md` — documented the manual dashboard proof path.
- `package.json` — exposed `verify:m004-s03`.

## Forward Intelligence

### What the next slice should know
- The final proof should compare `/admin`, `/admin/api/overview`, and `inspect:runs` directly, since they now describe the same bounded review/memory state.

### What's fragile
- If future work adds richer dashboard sections without reusing the shared overview snapshot, inspection drift will return quickly.

### Authoritative diagnostics
- `/admin/api/overview` is now the fastest structured surface for checking what the operator HTML should show and what `inspect:runs` should roughly agree with.

### What assumptions changed
- The first viable expansion surface did not need a new frontend stack; a small shared-runtime dashboard was enough to broaden the product honestly.
