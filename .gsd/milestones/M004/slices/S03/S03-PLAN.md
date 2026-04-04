# S03: Shared-runtime admin dashboard

**Goal:** Add one small read-only admin/dashboard surface on the existing runtime that exposes runtime status, recent review history, and repo-memory retrieval diagnostics without introducing a parallel product path.
**Demo:** Start the existing OpenReview server, open `/admin`, and see redacted runtime/config status plus recent review runs with memory hit/miss/stale state pulled from the same inspection data already used by `/readyz`, `/configz`, and `inspect:runs`.

## Must-Haves

- One new web admin surface is served from the existing Fastify runtime; no separate frontend app, service, or database path is introduced. (R022)
- The surface reuses existing inspection data and shared review contracts, especially persisted review runs plus `memoryContext` retrieval diagnostics from S01/S02. (R020, R022)
- Operators can inspect success, failure, and stale/miss memory states quickly from the dashboard while all existing redaction guarantees remain intact. (R009, R020, R022)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/integration/m004-s03-admin-dashboard.test.ts`
- `npm run verify:m004-s03` — boots the runtime with seeded run history, checks `/admin` and `/admin/api/overview`, and cross-checks that the rendered surface stays aligned with `/readyz`, `/configz`, and `inspect:runs` semantics.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: the dashboard view model is derived from the same runtime/config and persisted run state already exposed by current inspection surfaces.
- Inspection surfaces: `/admin`, `/admin/api/overview`, `/readyz`, `/configz`, and `npm run inspect:runs`.
- Failure visibility: the surface must make failed runs, last error codes, and memory `hit | miss | stale` state visible without requiring raw JSON spelunking.
- Redaction constraints: do not expose provider keys, webhook secrets, private keys, raw prompts, or unbounded repo content; only reuse already-bounded memory excerpts/paths that are safe on existing inspection surfaces.

## Integration Closure

- Upstream surfaces consumed: `src/http/app.ts`, `src/http/server.ts`, `src/http/runtime-inspection.ts`, `src/storage/sqlite.ts`, `scripts/inspect-runs.ts`, and `ReviewRequest.memoryContext` / retrieval diagnostics.
- New wiring introduced in this slice: one admin/dashboard route module, one shared inspection snapshot helper for the dashboard/JSON/script surfaces, and one verify/UAT path for the new runtime surface.
- What remains before the milestone is truly usable end-to-end: S04 still needs to prove the dashboard and memory-backed review loop together in one final integrated acceptance path.

## Tasks

- [x] **T01: Add failing contracts for the read-only admin dashboard surface** `est:45m`
  - Why: S03 needs an explicit product-surface contract before route/rendering work starts, otherwise the dashboard will drift into ad hoc HTML around whatever data is easiest to grab.
  - Files: `tests/integration/m004-s03-admin-dashboard.test.ts`, `tests/support/env.ts`
  - Do: Add failing integration tests that seed representative persisted runs (success, failure, and memory miss/stale cases), then assert that `/admin` renders a readable operator surface and `/admin/api/overview` returns a structured snapshot containing runtime status, recent run summaries, and memory retrieval diagnostics while staying redacted.
  - Verify: `npm test -- tests/integration/m004-s03-admin-dashboard.test.ts`
  - Done when: The failures isolate missing dashboard routes/view-model wiring rather than unrelated runtime behavior.
- [x] **T02: Implement shared inspection snapshot and dashboard routes on the existing runtime** `est:1h30m`
  - Why: The slice only matters if the new surface is truly on the shared runtime and truly reflects the same state operators already inspect elsewhere.
  - Files: `src/http/admin-dashboard.ts`, `src/http/runtime-inspection.ts`, `src/http/server.ts`, `scripts/inspect-runs.ts`
  - Do: Extract or add a reusable snapshot builder for runtime status and recent persisted runs, register read-only `/admin` and `/admin/api/overview` routes from the existing server runtime, and render a minimal server-side HTML dashboard that shows runtime/config summary, recent review outcomes, last error state, and memory retrieval status/selected paths without adding a frontend build pipeline or new persistence layer.
  - Verify: `npm test -- tests/integration/m004-s03-admin-dashboard.test.ts && npm run typecheck`
  - Done when: The HTML and JSON surfaces both reflect the same shared inspection data and stay redacted, bounded, and supportable.
- [x] **T03: Add slice verification and truthful browser/UAT proof for the dashboard** `est:45m`
  - Why: A user-visible runtime surface is not complete until a future agent can prove it from one command and one clear manual path.
  - Files: `scripts/verify-m004-s03.ts`, `package.json`, `docs/uat/m004-s03-admin-dashboard.md`
  - Do: Add a slice verify command that boots the server with seeded review history, fetches the dashboard HTML and JSON overview, asserts key operator signals and redaction behavior, and write a concise UAT doc for opening `/admin` in a browser on a live runtime and checking recent runs plus memory diagnostics.
  - Verify: `npm run verify:m004-s03`
  - Done when: One command proves the slice mechanically and one concise doc covers the truthful manual/browser proof path.

## Files Likely Touched

- `src/http/admin-dashboard.ts`
- `src/http/runtime-inspection.ts`
- `src/http/server.ts`
- `scripts/inspect-runs.ts`
- `tests/integration/m004-s03-admin-dashboard.test.ts`
- `tests/support/env.ts`
- `scripts/verify-m004-s03.ts`
- `docs/uat/m004-s03-admin-dashboard.md`
- `package.json`

## Pitfalls

- Do not create a second inspection model for the dashboard; it should consume the same runtime/run-state facts that back `/readyz`, `/configz`, and `inspect:runs`.
- Do not let the scope sprawl into auth, settings mutation, or a separate SPA/toolchain; this slice should stay a small read-only operator/admin surface.
- Do not expose secrets, raw prompts, full diffs, or unbounded repo memory in the UI or JSON endpoint just because the surface is “internal”.
- Do not hide failure or retrieval state behind visual polish; failed runs, `lastErrorCode`, and memory `hit | miss | stale` must be explicit and easy to scan.
- Do not bypass store/runtime abstractions with route-local SQL or one-off formatting logic that will diverge from existing CLI inspection surfaces.
- Do not imply this is a secure multi-tenant admin console; until auth exists, keep the surface positioned as a local/self-host operator view and document that boundary clearly.
