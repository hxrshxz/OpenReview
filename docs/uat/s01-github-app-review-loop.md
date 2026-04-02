# S01 UAT — GitHub App review loop

## Goal

Prove the real GitHub App-backed review loop for S01:

- one stable `OpenReview` check run
- one sticky PR summary comment
- reruns update the same GitHub surfaces instead of duplicating them
- degraded or failed reviews surface redacted diagnostics visibly

## Prerequisites

- A sandbox GitHub repository you control
- A GitHub App with pull request, checks, and issues/comment permissions installed on that repo
- OpenReview configured with:
  - `GITHUB_APP_ID`
  - `GITHUB_APP_PRIVATE_KEY`
  - `GITHUB_WEBHOOK_SECRET`
  - `OPENROUTER_API_KEY`
  - `OPENROUTER_MODEL`
  - `DATABASE_PATH`
- The service started from the slice branch with a reachable webhook endpoint

## Local preflight

1. Start the service with the real env loaded.
2. Confirm readiness:
   - `curl http://localhost:3000/healthz`
3. Confirm local inspection works:
   - `npm run inspect:runs`
4. Confirm automated fixture replay still passes before touching GitHub:
   - `npm run verify:s01`

## Sandbox flow

1. Open a same-repo pull request in the sandbox repo.
2. Wait for the `OpenReview` check run to appear.
3. Confirm the check first shows `in_progress`, then settles to one of:
   - `success` — review completed normally
   - `neutral` — degraded/partial provider output was published with diagnostics
   - `failure` — the review could not complete
4. Confirm exactly one sticky summary comment appears on the PR.
5. Inspect the summary comment:
   - it includes the OpenReview marker
   - it shows the latest run id and head SHA
   - it includes findings or an explicit no-findings/degraded/failure message
   - it includes redacted diagnostics only (no secrets or raw keys)
6. Push another commit to the PR.
7. Confirm the same `OpenReview` check run is updated rather than duplicated.
8. Confirm the same sticky summary comment is updated rather than duplicated.
9. If you intentionally trigger a degraded/failure path, confirm:
   - GitHub-visible output contains a stable redacted error code
   - local `npm run inspect:runs` shows matching run/delivery/publication state

## Pass criteria

- A signed PR webhook is accepted and processed
- The `OpenReview` check visibly transitions to a terminal conclusion
- The sticky summary comment updates across reruns instead of multiplying
- Findings and diagnostics match the final stored run state
- No webhook secret, GitHub private key, installation token, or OpenRouter API key appears in logs, comments, checks, or inspection output

## Notes

- If the GitHub check/comment surfaces duplicate instead of updating, inspect `review_publications` via `npm run inspect:runs` before changing code.
- If a rerun fails after a new push, compare the stored `headSha`, `phase`, and `lastErrorCode` fields first.
