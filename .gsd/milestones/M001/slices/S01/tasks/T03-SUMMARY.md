---
id: T03
parent: S01
milestone: M001
provides:
  - Signature-verified GitHub webhook ingestion, SQLite-backed delivery/run persistence, installation-scoped PR context collection, and canonical review-request orchestration.
key_files:
  - src/storage/sqlite.ts
  - src/github/app-client.ts
  - src/github/review-request.ts
  - src/jobs/review-runner.ts
  - src/github/webhook-handler.ts
  - src/http/app.ts
  - tests/github/webhook-handler.test.ts
  - tests/jobs/review-runner.test.ts
key_decisions:
  - Persist webhook deliveries and canonical review-request/result snapshots with redacted failure metadata directly in SQLite-backed `review_runs` state.
patterns_established:
  - Reserve the webhook delivery first, then persist or reuse review runs by repo/pr/headSha identity so duplicate deliveries return the original run and stale head-sha failures remain inspectable.
  - Build GitHub PR context behind a narrow installation-client interface so tests can inject fake clients while runtime uses real Octokit app-installation auth.
observability_surfaces:
  - SQLite-backed `webhook_deliveries` and `review_runs` state via `src/storage/sqlite.ts`
  - `tests/github/webhook-handler.test.ts`
  - `tests/jobs/review-runner.test.ts`
  - `tests/integration/s01-review-loop.test.ts`
  - `npm run typecheck`
duration: 33m
verification_result: passed
completed_at: 2026-04-02T09:53:00Z
blocker_discovered: false
---

# T03: Wire GitHub webhook auth, PR context gathering, and durable run orchestration

**Shipped signature-verified webhook intake, SQLite-backed delivery/run state, and installation-scoped PR-context orchestration that builds canonical `ReviewRequest` payloads.**

## What Happened

Implemented the GitHub ingress/orchestration path for S01.

- Added `src/storage/sqlite.ts` with the first durable schema for `webhook_deliveries`, `review_runs`, and `review_publications`, plus helpers for delivery dedupe, run creation, request/result persistence, and redacted failure state.
- Added `src/github/app-client.ts` as the narrow installation-scoped GitHub client boundary backed by real Octokit GitHub App auth for pull request metadata, changed files, and unified diff retrieval.
- Added `src/github/review-request.ts` to normalize GitHub PR data into the canonical `ReviewRequest` shape, including head-SHA mismatch detection and practical diff/file limits.
- Added `src/jobs/review-runner.ts` to dedupe by repo/pr/headSha, persist run rows, build GitHub review requests, optionally execute the shared review engine, and store failure codes when context building fails.
- Replaced the webhook placeholder in `src/github/webhook-handler.ts` with real HMAC signature verification, supported-action filtering, durable delivery reservation, duplicate-delivery reuse, and runner handoff.
- Extended `src/http/app.ts` with an injectable GitHub webhook route so the Fastify app can expose the real `/webhooks/github` path without hardwiring runtime dependencies into the T01 bootstrap shell.
- Rewrote `tests/github/webhook-handler.test.ts` and created `tests/jobs/review-runner.test.ts` to lock accepted deliveries, invalid signature rejection, duplicate-delivery dedupe, canonical request building, same-PR new-head-SHA reruns, and stale-head-SHA failure persistence.
- Updated `tests/integration/s01-review-loop.test.ts` so the app-level webhook route now exercises a real signed delivery and returns a queued review-run response.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts`
- `npm test -- tests/integration/s01-review-loop.test.ts tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts`

This verifies:

- invalid webhook signatures fail with `INVALID_WEBHOOK_SIGNATURE`
- duplicate delivery ids do not schedule a second run
- GitHub PR metadata/files/diff become the canonical `ReviewRequest`
- same repo/pr/headSha calls reuse the existing run while a new head SHA creates a fresh run
- stale head-sha mismatches persist `failed` run state with `STALE_HEAD_SHA`
- the Fastify webhook route accepts a correctly signed pull-request delivery and returns `202 queued`

## Diagnostics

Future agents can inspect T03 through:

- `src/storage/sqlite.ts` persisted `webhook_deliveries` and `review_runs` rows
- `tests/github/webhook-handler.test.ts` for ingress and dedupe expectations
- `tests/jobs/review-runner.test.ts` for canonical request building and stale-head visibility
- `tests/integration/s01-review-loop.test.ts` for app-level `/webhooks/github` behavior

## Deviations

- Added the injectable `/webhooks/github` route seam to `src/http/app.ts` during T03 instead of waiting for T04 so the app-level integration test could exercise the real webhook ingress path while keeping runtime composition flexible.

## Known Issues

- `tests/github/publisher.test.ts` and `scripts/verify-s01.ts` remain placeholders, so the slice is still blocked on T04 publication/diagnostics proof.
- The real runtime wiring that creates the Octokit-backed runner from env and composes publisher/inspection surfaces still remains for T04.

## Files Created/Modified

- `src/storage/sqlite.ts` — SQLite schema and durable delivery/run persistence helpers.
- `src/github/app-client.ts` — real GitHub App installation client factory backed by Octokit auth.
- `src/github/review-request.ts` — GitHub PR context normalization into canonical review requests.
- `src/jobs/review-runner.ts` — deduping review orchestration and failure persistence.
- `src/github/webhook-handler.ts` — verified webhook intake and runner handoff.
- `src/http/app.ts` — injectable `/webhooks/github` route registration.
- `tests/github/webhook-handler.test.ts` — signed-delivery and duplicate-delivery coverage.
- `tests/jobs/review-runner.test.ts` — runner contract coverage for canonical request building and stale head SHA behavior.
- `tests/integration/s01-review-loop.test.ts` — app-level signed webhook queueing verification.
- `.gsd/DECISIONS.md` — appended the persisted run-state shape decision for downstream publication work.
