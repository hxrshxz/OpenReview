---
id: M001
completed_at: 2026-04-02T12:36:00Z
verification_result: passed
---

# M001: Review Core — Summary

## Outcome

M001 is complete locally.

OpenReview now has:

- a GitHub App-backed hosted review loop with signed webhook intake
- canonical shared review contracts and an OpenRouter-backed review engine
- SQLite-backed delivery/run/publication persistence
- stable check-run + sticky summary publication
- diff-mapped inline findings
- repo-aware review shaping from `.openreview.yml`
- PR command-triggered reruns
- a local CLI path for staged/worktree/branch review
- self-host packaging/startup scaffolding and a final integrated verify command

## Proof

Automated proof surfaces now include:

- `npm run verify:s01`
- `npm run verify:s02`
- `npm run verify:s03`
- `npm run verify:m001`
- the full M001 Vitest suite

Manual proof surfaces now include:

- `docs/uat/s01-github-app-review-loop.md`
- `docs/uat/s02-inline-findings-commands-controls.md`
- `docs/uat/s03-local-cli-review-parity.md`
- `docs/uat/s04-self-host-and-final-proof.md`

## What Remains

M001 milestone closure is complete locally. Remaining project work now moves to:

- M002 — Review Intelligence & Workflow
- M003 — Provider Breadth & Deployment
- M004 — Product Expansion
