# S04 Research — Final multi-provider deployment proof

**Milestone:** M003  
**Slice:** S04 — Final multi-provider deployment proof  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Close M003 by proving a fresh self-host deployment can run the hosted webhook loop and local CLI loop through OpenRouter, one OpenAI-compatible profile, and Anthropic without depending on live external provider or GitHub services.

## Executive recommendation

Use **deterministic local fixture infrastructure** for both provider and GitHub APIs.

The core runtime and provider abstraction are already real by the end of S03. The missing piece is final assembly proof without flaky external dependencies. The highest-leverage move is to add safe base-URL override seams where needed and run the deployed stack against local HTTP fixtures that preserve the real network boundaries.

## Key findings

- OpenRouter needed a configurable base URL to participate in deterministic self-host proofing; without it, the final proof would require live OpenRouter calls.
- GitHub App and publisher clients also needed a configurable API base URL plus escaped-private-key normalization to make containerized self-host proof practical from env files.
- Host-to-container networking was less reliable than container-to-sidecar networking on this Linux rootless Docker setup, so a compose sidecar fixture service was the safer proof shape.
- The S03 readiness/config inspection surfaces were sufficient for final proof once the fixture topology was in place.

## Existing code and patterns

- `src/config/env.ts` — the right place to add safe override seams for deterministic proofing.
- `src/github/app-client.ts` and `src/github/publisher.ts` — existing real GitHub network boundaries that could be redirected to fixtures instead of mocked internally.
- `src/review/openrouter-provider.ts` — the one provider that still needed an override seam for local proof.
- `scripts/support/platform-fixture-server.ts` — deterministic sidecar fixture server reused by both integration and compose proofing.
- `tests/integration/m003-s03-self-host-ops.test.ts` — S03 proof pattern to extend into final assembly.

## Constraints

- Keep the proof truthful by exercising the real runtime entrypoint and real HTTP boundaries.
- Do not reintroduce provider-selection branching outside the shared factory.
- Do not leak active or inactive credentials while multiple provider env sets are present together.
- Keep the sidecar-fixture topology scoped to verification, not as a product runtime dependency.

## Common pitfalls

- Using host-only fixtures and assuming container-to-host networking behaves consistently across Linux rootless setups.
- Treating fake in-process client factories as equivalent to a real final deployment proof.
- Forgetting escaped private-key normalization for env-file driven GitHub App auth in containers.

## Open risks

- Multi-process proof wrappers can behave differently from direct command execution on some hosts, so the authoritative proof surfaces should remain the individual slice/final commands that actually passed.

## Sources

- Current OpenReview code plus direct investigation of Docker/rootless networking behavior during S04 implementation on 2026-04-02.
