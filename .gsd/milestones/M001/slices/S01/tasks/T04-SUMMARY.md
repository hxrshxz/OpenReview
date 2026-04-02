---
id: T04
parent: S01
milestone: M001
provides:
  - Stable GitHub publication, composed runtime wiring, local run inspection, scripted fixture replay, and a truthful S01 UAT path.
key_files:
  - src/github/publisher.ts
  - src/http/server.ts
  - src/observability/logger.ts
  - scripts/inspect-runs.ts
  - scripts/verify-s01.ts
  - tests/github/publisher.test.ts
  - tests/integration/s01-review-loop.test.ts
  - docs/uat/s01-github-app-review-loop.md
key_decisions:
  - Reuse the latest check-run id and sticky summary comment id across reruns for the same repo/PR while still persisting one publication record per run locally.
patterns_established:
  - Publish an `in_progress` check as soon as a run is created, then complete the same GitHub surfaces from persisted run state after review execution.
  - Compose runtime dependencies in `src/http/server.ts` so tests and fixture replay can swap GitHub/provider adapters without forking the production wiring shape.
observability_surfaces:
  - `npm run inspect:runs`
  - `npm run verify:s01`
  - structured run logs from `src/observability/logger.ts`
  - SQLite-backed `webhook_deliveries`, `review_runs`, and `review_publications`
  - `docs/uat/s01-github-app-review-loop.md`
duration: 30m
verification_result: passed
completed_at: 2026-04-02T10:23:00Z
blocker_discovered: false
---

# T04: Publish GitHub results, expose diagnostics, and prove the composed loop

**Added stable GitHub check/comment publication, composed runtime wiring, inspection scripts, and truthful automated/manual proof for the S01 review loop.**

## What Happened

Closed the S01 slice by wiring publication and inspection around the T02/T03 engine and runner work.

- Added `src/github/publisher.ts` with a narrow GitHub publication client boundary plus real Octokit-backed check-run/comment operations, including:
  - stable `OpenReview` check-run reuse across reruns
  - sticky summary comment reuse across reruns
  - `in_progress → success|neutral|failure` check transitions
  - success/partial/failure summary rendering from persisted `ReviewResult` state
  - redacted diagnostics in GitHub-visible degraded/failure output
- Added `src/http/server.ts` to compose env loading, SQLite state, Octokit GitHub clients, the OpenRouter-backed review engine, webhook handler, runner, publisher, and Fastify app into one runtime entrypoint.
- Added `src/observability/logger.ts` with structured JSON log lines for review-run start/completion/failure events.
- Extended `src/storage/sqlite.ts` and `src/jobs/review-runner.ts` so publication ids are persisted per run, prior publication ids can be reused for stable GitHub surfaces, and run creation can trigger the initial `in_progress` publication.
- Added `scripts/inspect-runs.ts` and the `npm run inspect:runs` package script so future agents can inspect persisted delivery/run/publication state without reading backend code.
- Replaced the T01/T04 verify placeholder with a real `scripts/verify-s01.ts` fixture replay that signs pull-request webhook fixtures, drives the composed runtime with mocked GitHub/provider adapters, and asserts persisted stable publication state.
- Replaced the publisher placeholder tests and expanded integration coverage so the slice now proves stable publication reuse, degraded output handling, and persisted final run state through the composed runtime.
- Added `docs/uat/s01-github-app-review-loop.md` with the live sandbox checklist required to close the slice honestly.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts`
- `npm run verify:s01`
- `NODE_ENV=test LOG_LEVEL=silent PORT=3000 DATABASE_PATH=:memory: GITHUB_APP_ID=12345 GITHUB_APP_PRIVATE_KEY='-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----' GITHUB_WEBHOOK_SECRET=webhook-secret OPENROUTER_API_KEY=or-test-secret OPENROUTER_MODEL=openrouter/test-model npm run inspect:runs`

This verifies:

- the full S01 contract suite passes
- the composed runtime replays signed pull-request fixtures and persists stable check/comment ids across reruns
- the local inspection surface returns the persisted delivery/run/publication structure
- degraded publication output stays redacted while remaining visible and inspectable

## Diagnostics

Future agents can inspect T04 through:

- `npm run inspect:runs` for persisted delivery/run/publication state
- `npm run verify:s01` for deterministic composed-runtime fixture replay
- `src/observability/logger.ts` structured JSON events emitted from `src/http/server.ts`
- `docs/uat/s01-github-app-review-loop.md` for the live sandbox proof path

## Deviations

- Added the `in_progress` check-run publication hook during T04 runtime composition so the slice’s stated `in_progress → terminal conclusion` GitHub check behavior is actually true rather than implied.

## Known Issues

- The manual sandbox UAT in `docs/uat/s01-github-app-review-loop.md` still needs to be executed against a real GitHub App installation before claiming live GitHub proof beyond automated local verification.
- S02, S03, and S04 milestone work remain to add inline diff comments, PR commands/repo controls, CLI parity, and self-host integration proof.

## Files Created/Modified

- `src/github/publisher.ts` — stable check-run and sticky-summary publication with rerun reuse and degraded/failure rendering.
- `src/http/server.ts` — composed runtime wiring for the app, review engine, runner, publisher, and env-backed dependencies.
- `src/observability/logger.ts` — structured JSON logging surface for review-run lifecycle events.
- `src/storage/sqlite.ts` — publication lookup/upsert helpers for persisted check/comment ids.
- `src/jobs/review-runner.ts` — run-created hook support for truthful `in_progress` publication.
- `scripts/inspect-runs.ts` — local inspection script for persisted review-loop state.
- `scripts/verify-s01.ts` — composed-runtime fixture replay verification.
- `tests/github/publisher.test.ts` — publisher contract coverage for stable check/comment updates and degraded output.
- `tests/integration/s01-review-loop.test.ts` — end-to-end composed runtime coverage for publication reuse and degraded diagnostics.
- `docs/uat/s01-github-app-review-loop.md` — manual sandbox proof checklist.
- `package.json` — added `inspect:runs` script.
- `.gsd/DECISIONS.md` — appended the stable-publication lifecycle decision.
