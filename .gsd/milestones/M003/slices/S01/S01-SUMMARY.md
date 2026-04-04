---
id: S01
parent: M003
milestone: M003
provides:
  - Provider-aware env parsing and one shared provider factory for server and CLI runtimes
  - An OpenAI-compatible adapter path alongside the existing OpenRouter adapter
  - Slice-level verification and UAT surfaces for provider switching
requires: []
affects:
  - S02
  - S03
key_files:
  - src/config/env.ts
  - src/review/provider-factory.ts
  - src/review/openai-compatible-provider.ts
  - src/http/server.ts
  - src/cli/main.ts
  - tests/integration/m003-s01-provider-selection.test.ts
  - scripts/verify-m003-s01.ts
key_decisions:
  - Provider selection now flows through one env-driven factory instead of entrypoint-specific adapter construction.
  - OpenRouter remains the default provider while one OpenAI-compatible path proves the generalized adapter contract.
patterns_established:
  - Conditional provider env validation keyed off `OPENREVIEW_PROVIDER`
  - Shared provider construction seam reused by both hosted and CLI entrypoints
observability_surfaces:
  - npm run inspect:runs
  - npm run verify:m003-s01
  - review_run.started / review_run.completed structured logs with provider/model diagnostics
  - docs/uat/m003-s01-provider-selection.md
drill_down_paths: []
duration: 1h15m
verification_result: passed
completed_at: 2026-04-02T15:22:14Z
---

# S01: Provider selection and normalized adapter contract

**Shared provider selection now drives both the hosted runtime and local CLI, with OpenRouter preserved as default and one OpenAI-compatible path added behind the same review contract.**

## What Happened

S01 removed the remaining OpenRouter-only coupling from runtime composition. `loadEnv` is now provider-aware through `OPENREVIEW_PROVIDER`, validates only the selected provider's config, and preserves OpenRouter as the default path for backward compatibility.

On top of that config boundary, OpenReview now has a shared `createReviewProviderFromEnv` factory used by both `src/http/server.ts` and `src/cli/main.ts`. The new `openai-compatible-provider` adapter follows the existing canonical review-result contract and reuses the same diagnostics shape, so provider switching does not leak into the review engine, publisher, or CLI renderer.

Finally, the slice added explicit proof surfaces: focused config/provider tests, an integration test that exercises hosted and CLI provider selection, a `verify:m003-s01` command, and a concise UAT doc for manual provider switching.

## Verification

- `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/integration/m003-s01-provider-selection.test.ts`
- `npm run verify:m003-s01`
- `npm run typecheck`

## Requirements Advanced

- R004 — Extended BYOK handling into a provider-aware config contract instead of a single-provider env shape.
- R005 — Replaced hard-coded OpenRouter entrypoint wiring with a shared provider factory that can add more adapters without changing the review engine.
- R021 — Activated provider-breadth work by proving one additional provider path through the same runtime and CLI contracts.

## Requirements Validated

- none

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

none

## Known Limitations

- Native non-OpenAI-compatible provider support is still pending S02.
- The self-host path now exposes a richer provider env contract, but deployment/readiness ergonomics are still the subject of S03.
- OpenAI-compatible support is intentionally one generic path today, not a broader matrix of named provider profiles.

## Follow-ups

- Add the first native adapter in S02 while preserving the same diagnostics and publication contract.
- Use the new provider-selection metadata as the basis for S03 readiness/config inspection surfaces.

## Files Created/Modified

- `src/config/env.ts` — added provider-aware env parsing and conditional validation.
- `src/review/provider-factory.ts` — introduced the shared provider construction seam.
- `src/review/openai-compatible-provider.ts` — added the first non-OpenRouter adapter path.
- `src/http/server.ts` — switched hosted runtime composition to the shared provider factory.
- `src/cli/main.ts` — switched CLI composition to the shared provider factory and added env injection for verification.
- `tests/config/provider-config.test.ts` — added provider-selection env validation coverage.
- `tests/review/provider-factory.test.ts` — added provider-factory and OpenAI-compatible adapter coverage.
- `tests/integration/m003-s01-provider-selection.test.ts` — proved hosted + CLI provider switching with real runtime wiring.
- `scripts/verify-m003-s01.ts` — added the slice-level composed verification command.
- `docs/uat/m003-s01-provider-selection.md` — added the manual provider-switch proof path.
- `.env.example` — documented the new provider-selection env contract.
- `package.json` — exposed the new verify script.

## Forward Intelligence

### What the next slice should know
- The cleanest seam is now `createReviewProviderFromEnv`; keep S02 native-provider work behind that boundary instead of branching inside `server.ts` or `main.ts`.

### What's fragile
- `src/config/env.ts` now carries provider-selection logic — if more providers are added quickly, extract provider-specific validation helpers before the file turns into a giant switchboard.

### Authoritative diagnostics
- `npm run verify:m003-s01` plus `tests/integration/m003-s01-provider-selection.test.ts` are the fastest trustworthy signals when provider wiring regresses.

### What assumptions changed
- The original assumption was that entrypoints could keep constructing providers directly; in practice, even one extra provider path made a shared provider factory the necessary stability boundary.
