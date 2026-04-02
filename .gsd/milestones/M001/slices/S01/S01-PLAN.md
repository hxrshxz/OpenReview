# S01: GitHub App review loop

**Goal:** Prove a real GitHub App-backed PR review loop that verifies pull request webhooks, builds canonical review contracts, runs an OpenRouter-backed bug/risk review with BYOK credentials, and publishes GitHub-visible status plus a sticky summary.
**Demo:** Install OpenReview on a sandbox repository, open or update a same-repo pull request, and see one `OpenReview` check plus one sticky PR summary comment generated from the shared review engine.

## Must-Haves

- Supported `pull_request` webhook deliveries (`opened`, `reopened`, `synchronize`, `ready_for_review`) are signature-verified from the raw body, deduped by delivery id, and scheduled for async review execution. (R001, R002)
- Installation-scoped GitHub access fetches PR metadata, changed files, and raw unified diff and normalizes them into canonical `ReviewRequest` / `ReviewResult` contracts for the shared review engine. (R001, R002)
- Review execution runs behind an explicit provider interface with an OpenRouter implementation that uses env-provided BYOK credentials, model selection, and redacted diagnostics. (R004, R005)
- GitHub publication creates or updates one stable `OpenReview` check run and one sticky PR summary comment with success, partial, or failure output. (R002; groundwork for R009)
- Durable run state captures delivery ids, repo/PR/headSha identity, phase, publication ids, and redacted failure codes so reruns and failures are inspectable locally. (R001, R002)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts`
- `npm run verify:s01` — replays signed pull-request fixtures through the composed app with mocked GitHub/OpenRouter adapters and asserts persisted run state plus check/comment publication.
- `docs/uat/s01-github-app-review-loop.md` manual sandbox proof — install the GitHub App on a test repo, open/update a same-repo PR, and confirm the check transitions `in_progress → success|neutral|failure` while the sticky summary comment updates instead of duplicating.

## Observability / Diagnostics

- Runtime signals: structured review-run logs with `deliveryId`, `installationId`, `repo`, `prNumber`, `headSha`, `phase`, `status`, and stable redacted `errorCode` fields; persisted delivery/run/publication rows in SQLite.
- Inspection surfaces: `/healthz`, `npm run inspect:runs`, `npm run verify:s01`, and the SQLite-backed delivery/run/publication state used by tests and local debugging.
- Failure visibility: persisted `lastErrorCode`, redacted `lastErrorMessage`, phase timestamps, attempt count, and GitHub check/summary text that mirrors failed or degraded status.
- Redaction constraints: never log webhook secrets, GitHub private keys, installation tokens, or raw OpenRouter API keys; truncate PR body/diff excerpts in error paths.

## Integration Closure

- Upstream surfaces consumed: GitHub `pull_request` webhooks, GitHub App installation-token auth, GitHub Pull Requests/Checks/Issues APIs, OpenRouter chat completions, and runtime env config (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, database path/config).
- New wiring introduced in this slice: Fastify app factory + webhook route, SQLite-backed state store, async review runner, installation-scoped Octokit client factory, OpenRouter review provider, and GitHub publisher composed into one backend entrypoint.
- What remains before the milestone is truly usable end-to-end: inline diff comments, PR command triggers, and repo controls in S02; local CLI parity in S03; self-host production proof and final failure-visibility hardening in S04.

## Tasks

- [x] **T01: Bootstrap the Node service and write failing slice tests** `est:45m`
  - Why: The repo is greenfield; S01 needs a runnable TypeScript/Vitest backend shell plus explicit failing assertions for the review loop before implementation starts.
  - Files: `package.json`, `tsconfig.json`, `src/http/app.ts`, `src/config/env.ts`, `tests/integration/s01-review-loop.test.ts`
  - Do: Initialize Node 20 + TypeScript + Vitest + Fastify app scaffolding, add env parsing and a minimal `/healthz` route, preserve raw-body-friendly request handling for the future webhook route, and create the named S01 tests so they fail on missing review-loop behavior instead of runner/setup errors.
  - Verify: `npm test -- tests/review/review-engine.test.ts tests/github/webhook-handler.test.ts tests/integration/s01-review-loop.test.ts` (expected red assertions for unimplemented S01 behavior; no setup/runtime failures)
  - Done when: The repo can run the slice tests under Vitest, `/healthz` responds from the app factory, and the remaining failures cleanly describe the S01 behavior still to implement.
- [x] **T02: Implement the typed review engine and OpenRouter adapter** `est:1h`
  - Why: S01 owns the shared review contracts and the first live BYOK/OpenRouter provider path that later GitHub and CLI flows must reuse.
  - Files: `src/review/contracts.ts`, `src/review/schema.ts`, `src/review/prompt.ts`, `src/review/openrouter-provider.ts`, `src/review/review-engine.ts`
  - Do: Define canonical `ReviewRequest` / `ReviewResult` types and validators, add the constrained bug/risk prompt, implement an OpenRouter-backed provider behind a narrow provider interface, and normalize malformed or missing-config responses into redacted diagnostics.
  - Verify: `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts`
  - Done when: Review engine tests are green and the provider path covers success, malformed-output, and missing-credential cases without leaking secrets.
- [x] **T03: Wire GitHub webhook auth, PR context gathering, and durable run orchestration** `est:1h`
  - Why: The slice is only real if valid GitHub App webhook deliveries create deduped review runs that fetch installation-scoped PR context and build the canonical request shape.
  - Files: `src/github/app-client.ts`, `src/github/review-request.ts`, `src/github/webhook-handler.ts`, `src/jobs/review-runner.ts`, `src/storage/sqlite.ts`
  - Do: Add SQLite-backed delivery/run/publication tables, implement GitHub App + installation client factories, verify `X-Hub-Signature-256` against the raw body, filter supported PR actions, dedupe by delivery id, fetch PR metadata/files/raw diff, and persist run state keyed by repo/pr/headSha.
  - Verify: `npm test -- tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts`
  - Done when: Supported webhook deliveries create persisted runs with canonical `ReviewRequest` payloads, invalid signatures are rejected, and duplicate deliveries or stale head SHAs do not spawn duplicate work.
- [ ] **T04: Publish GitHub results, expose diagnostics, and prove the composed loop** `est:1h`
  - Why: S01 closes only when the backend can publish GitHub-visible output, surface inspectable diagnostics, and prove the loop with automated fixture replay plus a truthful sandbox UAT path.
  - Files: `src/github/publisher.ts`, `src/observability/logger.ts`, `src/http/server.ts`, `scripts/verify-s01.ts`, `docs/uat/s01-github-app-review-loop.md`
  - Do: Implement the stable `OpenReview` check run + sticky summary comment publisher, wire structured logs and run inspection surfaces, compose the Fastify server/runtime, add fixture-replay and inspect scripts, and document the live GitHub App install/open/update PR walkthrough for sandbox verification.
  - Verify: `npm test -- tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts && npm run verify:s01`
  - Done when: Publisher and integration tests are green, local diagnostics can show run phase/error/publication state without reading backend code, and the sandbox UAT checklist is ready to prove a real repo install/open/update loop.

## Files Likely Touched

- `package.json`
- `tsconfig.json`
- `vitest.config.ts`
- `src/config/env.ts`
- `src/http/app.ts`
- `src/http/server.ts`
- `src/storage/sqlite.ts`
- `src/github/app-client.ts`
- `src/github/review-request.ts`
- `src/github/webhook-handler.ts`
- `src/github/publisher.ts`
- `src/jobs/review-runner.ts`
- `src/review/contracts.ts`
- `src/review/schema.ts`
- `src/review/prompt.ts`
- `src/review/openrouter-provider.ts`
- `src/review/review-engine.ts`
- `src/observability/logger.ts`
- `scripts/inspect-runs.ts`
- `scripts/verify-s01.ts`
- `tests/review/review-engine.test.ts`
- `tests/review/openrouter-provider.test.ts`
- `tests/github/webhook-handler.test.ts`
- `tests/jobs/review-runner.test.ts`
- `tests/github/publisher.test.ts`
- `tests/integration/s01-review-loop.test.ts`
- `docs/uat/s01-github-app-review-loop.md`
