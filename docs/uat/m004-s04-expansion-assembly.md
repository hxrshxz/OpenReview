# M004/S04 UAT — Final expansion assembly proof

## Goal

Prove that the new expansion capabilities work together with the trusted core reviewer loop:

- a hosted memory-backed review runs through the real webhook path
- the new `/admin` surface reflects the resulting run truthfully
- persisted inspection surfaces stay aligned
- the local CLI still works on the same fixture shape with memory diagnostics intact

## Local preflight

1. `npm run typecheck`
2. `npm test -- tests/integration/m004-s04-expansion-assembly.test.ts`
3. `npm run verify:m004-s04`
4. `npm run verify:m004`

## Manual flow

1. Start the OpenReview runtime locally with repo-memory and admin routes enabled.
2. Deliver a real or sandbox signed pull-request webhook for a repo whose bounded memory should produce a retrieval hit.
3. Confirm the hosted run succeeds and persists memory diagnostics:
   - `npm run openreview -- inspect runs`
4. Open the admin surface:
   - `http://localhost:3000/admin`
5. Confirm the dashboard shows:
   - the recent hosted run
   - review success/failure state
   - memory selection status such as `hit`, `miss`, or `stale`
6. Open the JSON overview:
   - `http://localhost:3000/admin/api/overview`
7. Confirm it matches the same state shown in HTML.
8. In a local repo with the same bounded memory sources, run:
   - `npm run openreview -- inspect memory --cwd <repo> --target staged`
   - `npm run openreview -- review --staged --cwd <repo>`
9. Confirm the CLI still works and exposes the same memory-hit diagnostics pattern as the hosted run.

## Pass criteria

- Hosted webhook review, admin/dashboard inspection, persisted run inspection, and CLI parity all work together.
- Admin and script inspection surfaces report the same bounded memory-backed truth.
- No secrets, private keys, or unbounded repo-memory dumps appear anywhere in the assembled path.
