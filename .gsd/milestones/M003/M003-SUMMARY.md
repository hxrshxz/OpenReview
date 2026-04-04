---
id: M003
completed_at: 2026-04-02T18:35:00Z
verification_result: passed
---

# M003: Provider Breadth & Deployment — Summary

## Outcome

M003 is complete locally.

OpenReview now has:

- shared provider selection for hosted and CLI runtimes
- OpenRouter plus one OpenAI-compatible provider path
- Anthropic as the first native non-OpenAI-compatible adapter
- canonical provider success/degraded/failure normalization across all supported adapters
- a supported compose-based self-host path with readiness and redacted config inspection
- final multi-provider deployment proof across OpenRouter, OpenAI-compatible, and Anthropic profiles using deterministic local HTTP fixtures instead of live upstream dependencies

## Proof

Automated proof surfaces now include:

- `npm test`
- `npm run verify:m003-s01`
- `npm run verify:m003-s02`
- `npm run verify:m003-s03`
- `npm run verify:m003-s04`
- the authoritative milestone-level proof chain:
  - `DOCKER_HOST=unix:///run/user/1000/docker.sock npm run verify:m003-s01 && npm run verify:m003-s02 && npm run verify:m003-s03 && DOCKER_HOST=unix:///run/user/1000/docker.sock npx tsx scripts/verify-m003-s04.ts`

Manual proof surfaces now include:

- `docs/uat/m003-s01-provider-selection.md`
- `docs/uat/m003-s02-anthropic-provider.md`
- `docs/uat/m003-s03-self-host-ops.md`
- `docs/uat/m003-s04-multi-provider-deployment-proof.md`

## What Remains

M003 milestone closure is complete locally. Remaining project work now moves to:

- M004 — Product Expansion
