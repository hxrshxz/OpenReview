# M004/S02 UAT — Memory-backed review usefulness

## Goal

Prove that repo-memory does more than attach extra context: it deterministically changes review behavior when the right memory source is retrieved, and hit/miss/stale states remain inspectable.

## Local preflight

1. `npm run typecheck`
2. `npm test -- tests/review/review-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/m004-s01-review-memory.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`
3. `npm run verify:m004-s02`

## Manual flow

1. Use a repo that contains a review-relevant context note such as `docs/architecture.md` plus a code change that should retrieve it.
2. Inspect the local retrieval result:
   - `npm run openreview -- inspect memory --cwd <repo> --target staged`
3. Confirm the artifact shows:
   - `selectionStatus`
   - selected source paths
   - a concise reason for hit or miss
4. Run a local review:
   - `npm run openreview -- review --staged --cwd <repo>`
5. Confirm the CLI output shows memory selection diagnostics.
6. Trigger a hosted review and inspect:
   - `npm run openreview -- inspect runs`
7. Confirm the persisted hosted request includes the same retrieval status and selected source paths.
8. To exercise a miss, use a diff that does not overlap the bounded memory sources and rerun `openreview inspect memory`.
9. To exercise a stale case, compare retrieval diagnostics from a memory artifact captured on one head SHA against a different active head SHA in tests or scripted verification.

## Pass criteria

- A relevant memory hit changes review behavior in the deterministic proof workflow.
- A miss keeps the review running and explains why nothing was selected.
- A stale case is explicitly labeled and inspectable.
- Hosted and CLI paths expose the same retrieval states through their inspection surfaces.
