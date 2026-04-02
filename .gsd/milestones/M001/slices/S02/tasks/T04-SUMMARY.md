---
id: T04
parent: S02
milestone: M001
provides:
  - PR command parsing/rerun handling, composed S02 fixture replay, and a truthful UAT path for repo-aware inline review plus command-triggered reruns.
key_files:
  - src/github/command-handler.ts
  - src/github/webhook-handler.ts
  - src/jobs/review-runner.ts
  - src/http/server.ts
  - scripts/verify-s02.ts
  - tests/github/command-handler.test.ts
  - tests/integration/s02-inline-review-flow.test.ts
  - docs/uat/s02-inline-findings-commands-controls.md
key_decisions:
  - Command-triggered reruns should reuse the same webhook/runner/publisher flow as automatic PR reviews, while bypassing same-head-sha dedupe so maintainers can request a rerun explicitly.
patterns_established:
  - Resolve the current PR head SHA for `issue_comment` command deliveries before reserving delivery/run state, then feed the command trigger into the shared scheduling path with optional path-scope overrides.
observability_surfaces:
  - structured `review_run.*` logs now include `triggerSource` and optional `pathScope`
  - `npm run verify:s02`
  - `tests/github/command-handler.test.ts`
  - `tests/integration/s02-inline-review-flow.test.ts`
  - `docs/uat/s02-inline-findings-commands-controls.md`
duration: 20m
verification_result: passed
completed_at: 2026-04-02T11:25:15Z
blocker_discovered: false
---

# T04: Handle PR commands, compose reruns, and prove the slice

**Added PR command parsing/rerun handling and closed S02 with composed verification plus a sandbox UAT path.**

## What Happened

Completed the interactive half of S02.

- Replaced the placeholder `src/github/command-handler.ts` with a real minimal command parser supporting:
  - `/openreview rerun`
  - `/openreview review path <glob>`
  - stable unsupported-command failure behavior
- Extended `src/github/webhook-handler.ts` to accept `issue_comment` command deliveries on pull requests, parse supported commands, resolve the current PR head SHA, and route command-triggered reruns through the same review-run scheduling path as automatic PR events.
- Extended `src/jobs/review-runner.ts` and `src/github/review-request.ts` so command-triggered reruns can bypass same-head-sha dedupe intentionally and optionally override review path scope.
- Updated `src/http/server.ts` structured logs so review-run completion/failure events now include `triggerSource` and optional `pathScope` metadata.
- Added `scripts/verify-s02.ts` and the `verify:s02` package script to replay a signed PR webhook plus a signed PR-command webhook through the composed runtime and assert stable rerun publication behavior.
- Added `docs/uat/s02-inline-findings-commands-controls.md` with the sandbox proof path for repo config, inline comments, and command-triggered reruns.
- Expanded `tests/integration/s02-inline-review-flow.test.ts` with a real command-rerun scenario that proves the stable summary/check surfaces are reused while a new run is created and inline comments publish again.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts`
- `npm run verify:s02`

This verifies:

- repo config parsing and policy-aware request shaping
- mapped inline publication and explicit unmapped degradation
- command parsing for rerun and focused-review syntax
- command-triggered reruns through the composed runtime
- stable summary/check reuse across automatic and command-triggered runs
- fixture-replay proof for the whole S02 loop

## Diagnostics

Future agents can inspect S02 through:

- structured `review_run.started|completed|failed` logs with `triggerSource`
- `npm run verify:s02` for deterministic composed-runtime proof
- `tests/integration/s02-inline-review-flow.test.ts` for command-rerun behavior
- `docs/uat/s02-inline-findings-commands-controls.md` for the live sandbox checklist

## Deviations

- The composed command path resolves the current PR head SHA in the webhook handler before reserving delivery/run state so command deliveries can remain inspectable without inventing a separate runner API.

## Known Issues

- The manual sandbox UAT for S02 still needs to be executed against a real GitHub App install before claiming live GitHub proof beyond automated local verification.
- S03 and S04 remain to add CLI parity and self-host/final integration proof for the milestone.

## Files Created/Modified

- `src/github/command-handler.ts` — real PR command parsing.
- `src/github/webhook-handler.ts` — issue-comment command handling and head-SHA resolution.
- `src/jobs/review-runner.ts` — command-triggered rerun support and optional path-scope override.
- `src/github/review-request.ts` — command path-scope merge into effective repo policy.
- `src/http/server.ts` — trigger-source/path-scope structured logging.
- `scripts/verify-s02.ts` — composed runtime fixture replay for S02.
- `tests/github/command-handler.test.ts` — command parser verification.
- `tests/integration/s02-inline-review-flow.test.ts` — command-rerun integration verification.
- `docs/uat/s02-inline-findings-commands-controls.md` — sandbox UAT proof path.
- `package.json` — added the `verify:s02` script.
