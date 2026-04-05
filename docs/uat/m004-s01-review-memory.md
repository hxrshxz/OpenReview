# M004/S01 UAT — Review-context memory foundation

## Goal

Prove that OpenReview can build one bounded repo-memory artifact and feed it into both hosted and local review flows:

- hosted review requests persist repo-memory context
- local CLI review requests use the same memory shape
- repo memory is inspectable directly without reading raw source code or DB rows

## Local preflight

1. `npm run typecheck`
2. `npm test -- tests/review/review-memory.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s01-review-memory.test.ts`
3. `npm run verify:m004-s01`

## Manual flow

1. In a repo with review-relevant context files, ensure at least some of these exist:
   - `README.md`
   - `package.json`
   - `tsconfig.json`
   - `docs/readme.md`
   - `docs/architecture.md`
2. Run:
   - `npm run openreview -- inspect memory --cwd <repo> --target worktree`
3. Confirm the resulting artifact is bounded, readable, and based only on those fixed candidate files.
4. Trigger a hosted review and inspect persisted local state with:
   - `npm run openreview -- inspect runs`
5. Confirm the stored `reviewRequest` includes `memoryContext`.
6. Run a local review:
   - `npm run openreview -- review --staged --cwd <repo>`
7. Confirm the review still uses the normal OpenReview output shape while now drawing on repo-memory context.

## Pass criteria

- Hosted and CLI review requests both carry bounded repo-memory context.
- `openreview inspect memory` provides a direct local inspection surface for the artifact.
- Hosted persistence exposes the same memory artifact through `openreview inspect runs`.
- No uncontrolled repository crawl or unbounded prompt context is introduced.
