---
id: T02
parent: S02
milestone: M002
provides:
  - Effective-policy precedence metadata and focused rerun shaping through the shared runtime path.
key_files:
  - src/github/command-handler.ts
  - src/github/review-request.ts
  - src/http/server.ts
  - tests/github/focused-command.test.ts
  - tests/integration/m002-s02-focused-rerun.test.ts
key_decisions:
  - Command-scoped path overrides should carry explicit precedence metadata and shape the shared review request instead of forking the review flow.
patterns_established:
  - Focused reruns override repo include scope through the existing path-scope merge point while preserving lifecycle-safe publication behavior and logging the effective scope.
observability_surfaces:
  - structured `review_run.*` logs with `pathScope`
  - persisted `reviewRequest.reviewPolicy.paths.include`
  - focused rerun tests and verify surfaces
duration: 15m
verification_result: passed
completed_at: 2026-04-02T13:10:00Z
blocker_discovered: false
---

# T02: Implement effective-policy precedence and focused rerun shaping

**Implemented explicit command precedence metadata and kept focused reruns on the shared runtime path with visible effective scope.**

## What Happened

- Extended `src/github/command-handler.ts` so focused review commands now carry explicit `precedence: 'command'` metadata.
- Reused the existing path-scope merge point in `src/github/review-request.ts` so focused reruns override repo include scope through the same request-shaping path.
- Kept the shared runtime and publication lifecycle intact; focused reruns continue through the same webhook/runner/publisher path and log `pathScope` for inspection.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts`

## Diagnostics

Future agents can inspect focused-scope behavior through:

- `review_run.completed` logs with `pathScope`
- persisted `reviewRequest.reviewPolicy.paths.include`
- the focused rerun integration test

## Deviations

none

## Known Issues

- The slice still needed `verify:m002-s02` and the UAT doc before closure.

## Files Created/Modified

- `src/github/command-handler.ts` — explicit command precedence metadata.
- `src/github/review-request.ts` — reused effective path-scope shaping for focused reruns.
- `src/http/server.ts` — focused rerun observability already surfaced through existing logs.
- `tests/github/focused-command.test.ts` — precedence proof.
- `tests/integration/m002-s02-focused-rerun.test.ts` — focused rerun proof.
