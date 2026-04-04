# M004/S03 UAT — Shared-runtime admin dashboard

## Goal

Prove that OpenReview exposes one new operator-facing product surface beyond GitHub App + CLI without creating a separate frontend app or runtime:

- `/admin` shows runtime status and recent review history
- `/admin/api/overview` exposes the same data in structured JSON
- memory hit/miss/stale diagnostics are visible from the dashboard
- the surface stays redacted and read-only

## Local preflight

1. `npm run typecheck`
2. `npm test -- tests/integration/m004-s03-admin-dashboard.test.ts`
3. `npm run verify:m004-s03`

## Manual flow

1. Start the OpenReview runtime locally.
2. Open:
   - `http://localhost:3000/admin`
3. Confirm the page shows:
   - readiness/runtime summary
   - selected provider and model
   - recent review runs
   - memory selection states such as `hit`, `miss`, or `stale`
4. Open:
   - `http://localhost:3000/admin/api/overview`
5. Confirm the JSON view matches the same underlying facts shown in the HTML page.
6. Cross-check with:
   - `curl http://localhost:3000/readyz`
   - `curl http://localhost:3000/configz`
   - `npm run inspect:runs`
7. Confirm no secrets, API keys, private keys, or raw prompts appear anywhere in the dashboard or JSON.

## Pass criteria

- `/admin` renders a useful read-only operator surface from the shared runtime.
- `/admin/api/overview` exposes the same state in structured JSON.
- Recent runs show failure state and memory hit/miss/stale information clearly.
- The surface remains redacted and does not introduce a separate app/runtime path.
