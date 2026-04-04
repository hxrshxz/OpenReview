---
id: S04
parent: M003
milestone: M003
provides:
  - Final multi-provider self-host deployment proof across OpenRouter, OpenAI-compatible, and Anthropic profiles
  - Deterministic provider/GitHub fixture infrastructure reusable by integration and deployment verification
  - Safe override seams for OpenRouter and GitHub API endpoints plus escaped-private-key handling for env-file deployment
requires:
  - slice: S02
    provides: Native/provider-breadth runtime support including Anthropic
  - slice: S03
    provides: Compose-based self-hosting with readiness and config inspection surfaces
affects:
  - M004
key_files:
  - tests/integration/m003-s04-multi-provider-deployment-proof.test.ts
  - scripts/support/platform-fixture-server.ts
  - scripts/support/platform-fixture-server-runner.ts
  - scripts/verify-m003-s04.ts
  - src/config/env.ts
  - src/github/app-client.ts
  - src/github/publisher.ts
  - src/review/openrouter-provider.ts
key_decisions:
  - The final assembly proof uses local HTTP fixtures for both provider and GitHub APIs instead of hidden in-process mocks.
  - OpenRouter and GitHub both gained safe base-URL override seams to make deterministic deployment proof possible.
patterns_established:
  - Final self-host proof should preserve real HTTP boundaries while replacing live external services with deterministic local fixtures
  - Escaped multiline secrets from env files must be normalized at the integration boundary, not pushed onto the operator
observability_surfaces:
  - /healthz
  - /readyz
  - /configz
  - npm run inspect:config
  - npm run inspect:runs
  - npm run verify:m003-s04
  - tests/integration/m003-s04-multi-provider-deployment-proof.test.ts
drill_down_paths: []
duration: 1h40m
verification_result: passed
completed_at: 2026-04-02T18:35:00Z
---

# S04: Final multi-provider deployment proof

**A fresh self-host deployment can now run the full hosted webhook loop and local CLI loop through OpenRouter, one OpenAI-compatible path, and Anthropic with truthful inspection surfaces and no live upstream dependencies.**

## What Happened

S04 closed M003 by adding the last seams required for truthful final proof: OpenRouter now accepts a safe base-URL override, GitHub clients can target a local API fixture endpoint, and escaped private keys from env files are normalized before GitHub App auth is created. Those changes made deterministic self-host deployment proof possible without corrupting the product runtime model.

On top of those seams, the slice introduced a reusable platform fixture server that simulates both GitHub and provider HTTP boundaries. Integration tests use it directly on localhost, while the final deployment proof uses it as a compose sidecar service so the real containerized runtime still talks over HTTP rather than through hidden test doubles.

The result is a final-assembly proof that boots fresh deployments per provider profile, exercises a signed webhook and the local CLI, and validates readiness, config inspection, persisted state, publication behavior, and redaction across OpenRouter, OpenAI-compatible, and Anthropic configurations.

## Verification

- `npm test`
- `npm run verify:m003-s04`
- `npm run typecheck`
- milestone-level proof rerun executed as the exact explicit command chain:
  - `DOCKER_HOST=unix:///run/user/1000/docker.sock npm run verify:m003-s01 && npm run verify:m003-s02 && npm run verify:m003-s03 && DOCKER_HOST=unix:///run/user/1000/docker.sock npx tsx scripts/verify-m003-s04.ts`

## Requirements Advanced

- R004 — Proved BYOK execution across three provider profiles in both hosted and CLI flows from the self-host boundary.
- R005 — Proved the provider abstraction handles OpenRouter, OpenAI-compatible, and native Anthropic without changing the core review/publication contract.
- R010 — Proved the self-host path can run fresh deployments through multiple provider profiles with inspectable operational surfaces.

## Requirements Validated

- none newly promoted here; this slice closes the integrated milestone proof for the requirements already advanced in S01-S03.

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

- The originally planned milestone wrapper command proved flaky under nested runner contexts on this host, so the authoritative milestone proof remained the explicit verified command chain rather than a single wrapped npm entrypoint.

## Known Limitations

- The deterministic sidecar fixture topology is for verification only, not part of the supported product runtime.
- `npm run verify:m003` wrapper behavior was not promoted as authoritative because nested-shell execution proved host-sensitive; use the explicit verified command chain from the Verification section.

## Follow-ups

- Use the new fixture infrastructure again if later milestones need truthful final-assembly proof without live external services.
- Carry the escaped-private-key normalization forward to any future self-host surfaces that read GitHub App credentials from env files.

## Files Created/Modified

- `tests/integration/m003-s04-multi-provider-deployment-proof.test.ts` — added final-assembly integration coverage across all three provider profiles.
- `scripts/support/platform-fixture-server.ts` — added deterministic GitHub/provider HTTP fixture behavior.
- `scripts/support/platform-fixture-server-runner.ts` — added a container-runner entrypoint for compose sidecar proofing.
- `scripts/verify-m003-s04.ts` — added the final deployment-proof command.
- `src/config/env.ts` — added GitHub/OpenRouter override seams and validation.
- `src/github/app-client.ts` — added GitHub API base-url support, 404-safe repo config fetches, and escaped-private-key normalization.
- `src/github/publisher.ts` — added GitHub API base-url support and escaped-private-key normalization.
- `src/review/openrouter-provider.ts` — added OpenRouter base-url override support.
- `docker-compose.yml` — retained the supported runtime path while supporting final proof topology.
- `.env.example` — documented the new safe override fields.
- `docs/uat/m003-s04-multi-provider-deployment-proof.md` — documented the manual final proof path.

## Forward Intelligence

### What the next slice should know
- The platform fixture server is the cleanest way to prove future expansion work truthfully without live external dependencies while preserving real HTTP integration boundaries.

### What's fragile
- Rootless Docker on this host was sensitive to some nested wrapper execution patterns; the reliable proof surfaces are the direct verified commands, not every possible shell wrapper around them.

### Authoritative diagnostics
- `npm test` plus `npm run verify:m003-s04` are the highest-signal final proof surfaces because together they cover both in-process integration and fresh deployment execution.

### What assumptions changed
- The initial assumption that host-side fixtures would be enough for container proof turned out wrong on this Linux/rootless Docker setup; the compose sidecar fixture topology was the durable solution.
