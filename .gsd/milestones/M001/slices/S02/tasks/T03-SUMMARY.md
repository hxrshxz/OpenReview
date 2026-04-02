---
id: T03
parent: S02
milestone: M001
provides:
  - Deterministic diff mapping, real inline finding publication, and persisted inline publication ids/diagnostics on top of the S01 summary/check lifecycle.
key_files:
  - src/github/diff-mapper.ts
  - src/github/inline-publisher.ts
  - src/github/publisher.ts
  - src/storage/sqlite.ts
  - tests/github/inline-publisher.test.ts
  - tests/integration/s02-inline-review-flow.test.ts
key_decisions:
  - Map findings against the persisted unified PR diff and publish inline comments using right-side line anchors, degrading explicitly when a finding cannot be mapped.
patterns_established:
  - Inline publication consumes both the persisted `reviewRequest` and `reviewResult`; summary/check publication stays stable while inline comment ids/diagnostics are persisted alongside the run publication record.
observability_surfaces:
  - `review_publications.inline_comment_ids_json` and `inline_error_code`
  - `npm test -- tests/github/inline-publisher.test.ts tests/integration/s02-inline-review-flow.test.ts`
  - `npm run typecheck`
duration: 20m
verification_result: passed
completed_at: 2026-04-02T11:13:38Z
blocker_discovered: false
---

# T03: Publish inline findings with diff mapping and persisted diagnostics

**Added diff-mapped inline review publication and persisted inline publication diagnostics without breaking the stable S01 summary/check lifecycle.**

## What Happened

Implemented the inline finding publication path for S02.

- Added `src/github/diff-mapper.ts` to map canonical findings against the persisted unified PR diff using right-side line anchors.
- Replaced the placeholder `src/github/inline-publisher.ts` with a real inline publisher that consumes both `reviewRequest` and `reviewResult`, creates inline review comments for mapped findings, and returns explicit partial diagnostics for unmapped findings.
- Extended `src/github/publisher.ts` so the existing GitHub publisher now publishes inline comments when a run has both a persisted request and actionable findings, while still preserving the stable summary comment and check-run reuse from S01.
- Extended `src/storage/sqlite.ts` so `review_publications` can persist inline comment ids and inline degradation codes for later inspection.
- Updated the S02 inline publisher and integration tests to use realistic diff context and to verify real inline comment creation plus persisted inline publication ids.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/github/inline-publisher.test.ts tests/integration/s02-inline-review-flow.test.ts`

Also reran the broader S02 bootstrap suite to confirm the only remaining failures are the command-path ones owned by T04:

- `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts`
  - repo-config tests passed
  - inline publisher tests passed
  - integration test passed
  - command handler tests still fail on `S02_COMMAND_HANDLER_NOT_IMPLEMENTED`

## Diagnostics

Future agents can inspect T03 through:

- `review_publications.inline_comment_ids_json` and `inline_error_code` in SQLite-backed state
- `tests/github/inline-publisher.test.ts` for direct diff-mapping/publication behavior
- `tests/integration/s02-inline-review-flow.test.ts` for composed runtime inline publication behavior

## Deviations

- Tightened the inline publisher contract to require the canonical `reviewRequest` in addition to `reviewResult`, because realistic diff mapping is impossible from findings alone.

## Known Issues

- PR comment command parsing/rerun orchestration remains unimplemented; `tests/github/command-handler.test.ts` is still intentionally red for T04.
- The current diff mapper only targets right-side single-line anchors; richer anchor shapes can be added later if needed.

## Files Created/Modified

- `src/github/diff-mapper.ts` — deterministic finding-to-diff mapping.
- `src/github/inline-publisher.ts` — real inline review comment publication with explicit partial degradation.
- `src/github/publisher.ts` — integrated inline publication into the stable GitHub publication flow.
- `src/storage/sqlite.ts` — persisted inline comment ids and inline error codes.
- `tests/github/inline-publisher.test.ts` — realistic mapped/unmapped inline publication coverage.
- `tests/integration/s02-inline-review-flow.test.ts` — composed runtime inline publication verification.
- `.gsd/DECISIONS.md` — appended the inline anchor strategy decision.
