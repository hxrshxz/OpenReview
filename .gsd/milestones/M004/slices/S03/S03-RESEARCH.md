# S03 Research — Shared-runtime admin dashboard

**Milestone:** M004  
**Slice:** S03 — Shared-runtime admin dashboard  
**Date:** 2026-04-03  
**Status:** Complete

## Slice goal

Add one new product surface beyond GitHub App + CLI while reusing the shared runtime, stored run state, and memory diagnostics already established in earlier slices.

## Executive recommendation

Use a **small read-only admin dashboard** served directly from the existing Fastify runtime.

This is the smallest truthful expansion surface because it introduces a new user-visible entrypoint without adding a separate frontend app, storage layer, or deployment path. It can reuse `/readyz`, `/configz`, recent run state, and repo-memory retrieval diagnostics instead of inventing a parallel data model.

## Key findings

- `src/http/app.ts` / `src/http/server.ts` already own the runtime surface, so the dashboard should register there.
- `runtime-inspection.ts` was the right place to add a reusable overview snapshot for both HTML and JSON rendering.
- `inspect:runs` and persisted `reviewRequest.memoryContext` already contain the most important operator/debug signals; the dashboard only needed a bounded summary view.

## Constraints

- Keep the surface read-only and server-rendered.
- Do not introduce a SPA, auth system, or new database path.
- Reuse existing redaction boundaries and bounded memory excerpts.

## Sources

- Current runtime/inspection code plus the S03 subagent planning pass on 2026-04-03.
