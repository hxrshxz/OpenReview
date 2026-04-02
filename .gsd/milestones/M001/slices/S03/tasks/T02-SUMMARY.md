---
id: T02
parent: S03
milestone: M001
provides:
  - Real local git diff collection, local repo-config loading, and canonical local request shaping for staged/worktree/branch modes.
key_files:
  - src/cli/git-diff.ts
  - src/cli/local-review-request.ts
  - src/config/local-repo-config.ts
  - tests/support/git-fixture.ts
  - tests/cli/local-review-request.test.ts
  - tests/integration/s03-cli-review.test.ts
key_decisions:
  - S03 local request building should use real git fixture repos and the same repo-policy schema as the GitHub flow instead of ambient workspace state or a CLI-only config model.
patterns_established:
  - Local review parity is exercised against temporary real git repos in tests, then shaped into the shared `ReviewRequest` contract with policy filtering applied before provider execution.
observability_surfaces:
  - `npm test -- tests/cli/local-review-request.test.ts tests/integration/s03-cli-review.test.ts`
  - `npm run typecheck`
  - explicit `LocalGitError` failures from `src/cli/git-diff.ts`
duration: 20m
verification_result: passed
completed_at: 2026-04-02T11:48:00Z
blocker_discovered: false
---

# T02: Implement local diff collection and canonical request shaping

**Added real local git diff collection, local repo-config loading, and canonical request shaping for staged/worktree/branch CLI review modes.**

## What Happened

- Implemented `src/cli/git-diff.ts` to collect staged, worktree, and branch diffs from real git commands with explicit `LocalGitError` failure behavior.
- Added `src/config/local-repo-config.ts` so the CLI path loads `.openreview.yml` from the filesystem while reusing the shared repo-config schema from S02.
- Implemented `src/cli/local-review-request.ts` to shape local git state into the canonical `ReviewRequest` contract with repo-policy filtering/limits applied before provider execution.
- Added `tests/support/git-fixture.ts` so S03 request and CLI tests run against deterministic temporary git repositories instead of ambient workspace state.
- Updated the S03 local request and integration tests to use staged/worktree/branch fixture repos realistically.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`

This proves:

- staged, worktree, and branch modes build canonical requests
- local repo policy is attached to the request
- the local path is now deterministic under test using real temporary git repos

## Diagnostics

Future agents can inspect T02 through:

- `tests/support/git-fixture.ts` fixture repos
- `tests/cli/local-review-request.test.ts` for local request parity
- `LocalGitError` from `src/cli/git-diff.ts` when git collection fails

## Deviations

- Added the temporary git fixture helper during T02 so the request/CLI tests are grounded in real git behavior rather than depending on ambient repo state.

## Known Issues

- The CLI entrypoint/output rendering still needs formal slice proof wiring and documentation for T03/T04, even though a basic implementation now exists.

## Files Created/Modified

- `src/cli/git-diff.ts` — real local git diff collector.
- `src/cli/local-review-request.ts` — canonical local request builder.
- `src/config/local-repo-config.ts` — local repo-config loader.
- `tests/support/git-fixture.ts` — deterministic temporary git repo helper.
- `tests/cli/local-review-request.test.ts` — realistic staged/worktree/branch request tests.
- `tests/integration/s03-cli-review.test.ts` — local CLI integration now runs against a fixture repo.
