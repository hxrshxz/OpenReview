---
estimated_steps: 5
estimated_files: 6
---

# T02: Implement local diff collection and canonical request shaping

**Slice:** S03 — Local CLI review parity
**Milestone:** M001

## Description

Build the local adapter over the shared review boundary. This task adds real git diff collection for staged, worktree, and branch modes; loads local repo policy from `.openreview.yml`; and shapes validated canonical `ReviewRequest` payloads for the shared review engine.

## Steps

1. Add real local git diff/file collection under `src/cli/git-diff.ts`.
2. Add local repo-config loading from the filesystem using the existing shared repo-config schema.
3. Implement `src/cli/local-review-request.ts` to shape canonical requests for staged, worktree, and branch modes.
4. Keep local request shaping aligned with the same review-policy semantics used by the GitHub path.
5. Green the local request tests and restore CLI integration prerequisites.

## Must-Haves

- [ ] Staged, worktree, and branch diff modes produce canonical validated review requests.
- [ ] Local repo config shapes the request using the same policy semantics as the GitHub flow.

## Verification

- `npm test -- tests/cli/local-review-request.test.ts tests/integration/s03-cli-review.test.ts`
- `npm run typecheck`

## Observability Impact

- Signals added/changed: explicit local git/config failure paths and validated local request snapshots.
- How a future agent inspects this: run the CLI request tests or inspect the built local request in the integration path.
- Failure state exposed: git/config/request-shaping failures surface explicit thrown error codes/types instead of implicit malformed requests.

## Inputs

- `src/review/*` — shared review boundary from S01.
- `src/config/repo-config.ts` and `src/github/review-request.ts` — the existing repo-policy semantics to mirror locally.

## Expected Output

- `src/cli/git-diff.ts`, `src/cli/local-review-request.ts`, and any local config adapter code needed for canonical request parity.