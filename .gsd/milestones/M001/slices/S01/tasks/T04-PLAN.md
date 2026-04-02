---
estimated_steps: 5
estimated_files: 8
---

# T04: Publish GitHub results, expose diagnostics, and prove the composed loop

**Slice:** S01 — GitHub App review loop
**Milestone:** M001

## Description

Close the slice by making results visible where users actually live: GitHub. This task adds check-run and sticky-summary publication, structured run diagnostics, the composed server/runtime entrypoint, and both scripted and manual proof that the end-to-end review loop works at the stated integration level.

## Steps

1. Implement `src/github/publisher.ts` to create/update one stable `OpenReview` check run and one sticky PR summary issue comment, including success/partial/failure conclusions and publication ids.
2. Add `src/observability/logger.ts`, `src/http/server.ts`, and `scripts/inspect-runs.ts` so webhook requests and review phases emit structured logs and local inspection can show delivery/run/publication state.
3. Green `tests/github/publisher.test.ts` and `tests/integration/s01-review-loop.test.ts` so the composed app proves check transitions, sticky-comment updates, redacted degraded output, and final run-state persistence.
4. Add `scripts/verify-s01.ts` to replay signed pull-request fixtures through the composed runtime and assert the publication + diagnostics surfaces automatically.
5. Document `docs/uat/s01-github-app-review-loop.md` with the sandbox GitHub App install/open/update walkthrough needed to truthfully close the slice's real-runtime integration proof.

## Must-Haves

- [ ] GitHub surfaces show one stable `OpenReview` check and one sticky summary comment that update rather than duplicate across reruns.
- [ ] Future agents can inspect local run status and redacted failure context without reading backend code, and the slice includes a truthful sandbox UAT path.

## Verification

- `npm test -- tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts`
- `npm run verify:s01`
- Follow `docs/uat/s01-github-app-review-loop.md` against a sandbox repo and confirm the check/comment surfaces behave as documented.

## Observability Impact

- Signals added/changed: structured logs, persisted publication ids, explicit `success|partial|failed` run states, and GitHub-rendered error summaries.
- How a future agent inspects this: `npm run inspect:runs`, `npm run verify:s01`, GitHub check/comment output, and the SQLite state store.
- Failure state exposed: last publish phase, redacted provider/config errors, and retry-relevant run metadata become visible without tailing raw backend internals.

## Inputs

- `src/jobs/review-runner.ts` and `src/storage/sqlite.ts` from T03 — the publisher and diagnostics layers depend on persisted run state.
- `tests/integration/s01-review-loop.test.ts` from T01 — the final slice demo assertions that this task must turn green.

## Expected Output

- `src/github/publisher.ts`, `src/http/server.ts`, `src/observability/logger.ts`, `scripts/inspect-runs.ts`, `scripts/verify-s01.ts` — the composed runtime, GitHub publication, and local diagnostics surfaces.
- `docs/uat/s01-github-app-review-loop.md` — the live sandbox proof path required by the slice's honest integration claim.
