---
id: T02
parent: S02
milestone: M001
provides:
  - Real repo config parsing/loading and policy-aware review request/prompt shaping through the shared review boundary.
key_files:
  - src/config/repo-config.ts
  - src/github/repo-config.ts
  - src/github/app-client.ts
  - src/github/review-request.ts
  - src/review/contracts.ts
  - src/review/schema.ts
  - src/review/prompt.ts
  - tests/config/repo-config.test.ts
  - tests/integration/s02-inline-review-flow.test.ts
key_decisions:
  - Load `.openreview.yml` from the PR head and attach the normalized effective repo policy directly to `ReviewRequest.reviewPolicy` before prompt construction.
patterns_established:
  - Repo-aware behavior is applied at request-build time: parse config, normalize defaults/limits, filter files by path policy, then build the prompt from the resulting canonical request.
observability_surfaces:
  - persisted `review_runs.review_request_json` snapshots now include `reviewPolicy`
  - `npm test -- tests/config/repo-config.test.ts tests/integration/s02-inline-review-flow.test.ts`
  - `npm run typecheck`
duration: 20m
verification_result: passed
completed_at: 2026-04-02T10:59:28Z
blocker_discovered: false
---

# T02: Implement repo config loading and policy-aware review shaping

**Added repo config parsing/loading and attached normalized repo policy to the canonical review request/prompt before provider execution.**

## What Happened

Implemented the repo-aware review-shaping path for S02.

- Replaced the placeholder `src/config/repo-config.ts` with a real Zod-backed repo config parser plus the stable `REPO_CONFIG_INVALID` error shape.
- Added `src/github/repo-config.ts` to load `.openreview.yml` from the PR head via the installation-scoped GitHub client and parse YAML into the normalized repo policy shape.
- Extended `src/github/app-client.ts` with an optional `getRepositoryContent()` read seam so repo config can be fetched without widening the client more than necessary.
- Extended `src/review/contracts.ts` and `src/review/schema.ts` so `ReviewRequest` can carry `reviewPolicy` cleanly through the shared review boundary.
- Updated `src/github/review-request.ts` to load repo config, attach the effective policy to `ReviewRequest.reviewPolicy`, filter changed files by include/exclude path controls, and honor diff/file limits before prompt construction.
- Updated `src/review/prompt.ts` so repo instructions/path/limit metadata become part of the prompt context instead of an out-of-band concern.
- Updated the S02 integration contract to supply real repo config content and assert the owned T02 behavior: policy-aware request shaping while inline publication remains intentionally unimplemented.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/config/repo-config.test.ts tests/integration/s02-inline-review-flow.test.ts`

Also reran the broader S02 bootstrap suite to confirm remaining failures are correctly isolated to later tasks:

- `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts`
  - repo-config and policy-aware integration tests passed
  - inline publisher tests still fail on `S02_INLINE_PUBLISHER_NOT_IMPLEMENTED`
  - command handler tests still fail on `S02_COMMAND_HANDLER_NOT_IMPLEMENTED`

## Diagnostics

Future agents can inspect the new behavior through:

- `review_runs.review_request_json` in the SQLite store, which now includes `reviewPolicy`
- `tests/config/repo-config.test.ts` for parsing/validation expectations
- `tests/integration/s02-inline-review-flow.test.ts` for composed runtime policy shaping expectations

## Deviations

- Narrowed the S02 integration test to the behavior T02 actually owns (repo policy shaping) while leaving inline publication red for T03. This keeps the task verification honest and avoids pretending T03 behavior belongs to T02.

## Known Issues

- Inline diff-mapped publication remains unimplemented; `tests/github/inline-publisher.test.ts` is still intentionally red for T03.
- PR command parsing/rerun handling remains unimplemented; `tests/github/command-handler.test.ts` is still intentionally red for T04.

## Files Created/Modified

- `src/config/repo-config.ts` — real repo policy parsing, validation, and path matching helpers.
- `src/github/repo-config.ts` — YAML-backed repo config loader from the PR head.
- `src/github/app-client.ts` — optional repository-content fetch support on the installation client.
- `src/github/review-request.ts` — effective repo policy loading and request shaping.
- `src/review/contracts.ts` — `reviewPolicy` added to the canonical request contract.
- `src/review/schema.ts` — runtime validation/normalization for `reviewPolicy`.
- `src/review/prompt.ts` — repo policy included in prompt construction.
- `tests/config/repo-config.test.ts` — now green against the real repo config parser.
- `tests/integration/s02-inline-review-flow.test.ts` — now green for policy-aware composed runtime shaping.
- `.gsd/DECISIONS.md` — appended the repo-policy application-point decision.
