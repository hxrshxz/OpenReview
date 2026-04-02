---
estimated_steps: 5
estimated_files: 8
---

# T03: Wire GitHub webhook auth, PR context gathering, and durable run orchestration

**Slice:** S01 — GitHub App review loop
**Milestone:** M001

## Description

Make GitHub App events real. This task adds installation-scoped GitHub auth, raw-body signature verification, supported-action filtering, durable delivery/run state, and review-run orchestration that fetches PR metadata/files/raw diff and maps them into the canonical `ReviewRequest`.

## Steps

1. Add `src/storage/sqlite.ts` plus the first migration/schema for durable `webhook_deliveries`, `review_runs`, and `review_publications` state.
2. Implement `src/github/app-client.ts` to build app-level and installation-scoped Octokit clients from env config without leaking private keys or tokens.
3. Implement `src/github/review-request.ts` to fetch PR metadata, changed files, and raw unified diff and normalize them into the shared `ReviewRequest` shape with practical S01 size limits.
4. Implement `src/github/webhook-handler.ts` and `src/jobs/review-runner.ts` so valid supported `pull_request` deliveries are signature-verified, deduped by `X-GitHub-Delivery`, persisted by repo/pr/headSha identity, and handed off to the shared review engine.
5. Green `tests/github/webhook-handler.test.ts` and add `tests/jobs/review-runner.test.ts` for invalid signature rejection, duplicate-delivery skipping, supported-action handling, and installation-token-based PR context gathering.

## Must-Haves

- [ ] Only valid supported PR webhooks create review runs, and duplicate deliveries or stale head SHAs do not trigger duplicate work.
- [ ] The review runner produces canonical `ReviewRequest` payloads from GitHub API data and persists enough run state to support publication updates and retries.

## Verification

- `npm test -- tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts`
- Confirm the tests cover invalid signature rejection, duplicate delivery id handling, and same-PR new-head-SHA rerun creation.

## Observability Impact

- Signals added/changed: persisted delivery/run phase transitions keyed by `deliveryId`, `repo`, `prNumber`, and `headSha`.
- How a future agent inspects this: query the SQLite tables or run the targeted webhook/runner test suites.
- Failure state exposed: webhook auth failures, unsupported actions, and PR-context fetch errors become stored run states with stable error codes.

## Inputs

- `src/review/review-engine.ts` and review contracts from T02 — the runner must build requests for this shared boundary.
- `tests/github/webhook-handler.test.ts` from T01 — the failing ingress assertions that define correct webhook behavior.

## Expected Output

- `src/github/app-client.ts`, `src/github/review-request.ts`, `src/github/webhook-handler.ts`, `src/jobs/review-runner.ts`, `src/storage/sqlite.ts` — the GitHub ingress and orchestration path for S01.
- `tests/jobs/review-runner.test.ts` — durable proof that GitHub API shapes become the shared review request contract.
