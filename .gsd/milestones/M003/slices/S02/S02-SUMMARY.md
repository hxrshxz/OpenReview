---
id: S02
parent: M003
milestone: M003
provides:
  - Anthropic as the first native non-OpenAI-compatible provider adapter
  - Canonical native-provider success/degraded/failure normalization through the shared provider factory
  - Shared provider helper utilities for text extraction, usage mapping, markdown-fence stripping, and diagnostics merging
requires:
  - slice: S01
    provides: Provider-aware env parsing and the shared provider factory seam used by hosted and CLI runtimes
affects:
  - S03
  - S04
key_files:
  - src/review/anthropic-provider.ts
  - src/review/provider-helpers.ts
  - src/config/env.ts
  - src/review/provider-factory.ts
  - tests/review/anthropic-provider.test.ts
  - tests/integration/m003-s02-anthropic-provider.test.ts
  - scripts/verify-m003-s02.ts
key_decisions:
  - Anthropic is the first native non-OpenAI-compatible provider adapter.
  - Shared provider helper utilities now own repeated normalization behavior across adapters.
patterns_established:
  - Native provider adapters must normalize back into canonical `ReviewResult` outcomes and diagnostics
  - Provider-specific config remains conditional on `OPENREVIEW_PROVIDER`
observability_surfaces:
  - npm run inspect:runs
  - npm run verify:m003-s02
  - review_run.started / review_run.completed structured logs with provider/model/errorCode
  - docs/uat/m003-s02-anthropic-provider.md
drill_down_paths: []
duration: 1h20m
verification_result: passed
completed_at: 2026-04-02T17:07:36Z
---

# S02: Native provider adapters and failure normalization

**OpenReview now supports Anthropic as its first native provider, with hosted and CLI flows preserving canonical success, degraded, and failure behavior through the shared provider factory.**

## What Happened

S02 extended the provider layer from “generic multi-provider” to a real native-provider proof. Anthropic was added behind the existing `createReviewProviderFromEnv` seam, so neither `src/http/server.ts` nor `src/cli/main.ts` needed new provider-specific branching.

To keep adapter growth maintainable, the slice extracted shared provider utilities for text extraction, usage mapping, markdown-fence stripping, and diagnostics merging. OpenRouter and the OpenAI-compatible adapter now reuse those helpers, while the new Anthropic adapter translates the Messages API shape (`/v1/messages`, content blocks, input/output tokens, native auth headers) into the same canonical review contract used everywhere else.

The slice then proved the behavior at three levels: focused env/factory/provider tests, an integration test covering hosted and CLI Anthropic execution, and a slice verify command that exercises success, degraded, and failure Anthropic runs while checking secret redaction through local inspection surfaces.

## Verification

- `npm test`
- `npm run verify:m003-s01`
- `npm run verify:m003-s02`
- `npm run typecheck`

## Requirements Advanced

- R004 — Extended BYOK handling to a native provider with its own auth headers and env contract.
- R005 — Proved the provider abstraction against a truly non-OpenAI-compatible API shape without changing the review engine or publisher.

## Requirements Validated

- R021 — Verified broader native provider support through Anthropic with `npm test` coverage and `npm run verify:m003-s02` composed proof.

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

none

## Known Limitations

- Anthropic is the only native provider today; additional native providers such as Gemini remain future work.
- Deployment/readiness/config inspection hardening is still pending S03.
- Provider helpers are intentionally small; if more native providers land quickly, they may need another extraction pass.

## Follow-ups

- Use the richer provider metadata and stable multi-provider env contract in S03 health/readiness/config inspection surfaces.
- Keep future native adapters behind `createReviewProviderFromEnv` and reuse `src/review/provider-helpers.ts` unless a provider forces a better abstraction.

## Files Created/Modified

- `src/review/anthropic-provider.ts` — added the native Anthropic Messages API adapter.
- `src/review/provider-helpers.ts` — centralized shared adapter normalization helpers.
- `src/config/env.ts` — added conditional Anthropic config validation and defaults.
- `src/review/provider-factory.ts` — routed `OPENREVIEW_PROVIDER=anthropic` through the shared factory.
- `src/review/openrouter-provider.ts` — switched to shared provider helpers.
- `src/review/openai-compatible-provider.ts` — switched to shared provider helpers.
- `tests/review/anthropic-provider.test.ts` — added Anthropic adapter contract coverage.
- `tests/integration/m003-s02-anthropic-provider.test.ts` — proved hosted + CLI Anthropic wiring and degraded behavior.
- `tests/config/provider-config.test.ts` — added Anthropic env validation coverage.
- `tests/review/provider-factory.test.ts` — added Anthropic provider-factory coverage.
- `tests/support/env.ts` — added Anthropic defaults for test env generation.
- `scripts/verify-m003-s02.ts` — added the slice-level verification command.
- `docs/uat/m003-s02-anthropic-provider.md` — added the manual Anthropic proof path.
- `.env.example` — documented Anthropic config alongside existing providers.
- `package.json` — exposed `verify:m003-s02`.

## Forward Intelligence

### What the next slice should know
- The provider layer is now strong enough that S03 can focus on self-host ergonomics and safe config inspection instead of more adapter restructuring.

### What's fragile
- `src/config/env.ts` is still the densest provider-selection file — if S03 adds runtime config inspection, avoid duplicating its branching logic in a second place.

### Authoritative diagnostics
- `npm run verify:m003-s02` is the fastest trustworthy signal for native-provider regressions because it proves hosted success, degraded output, request failure, inspection state, and CLI behavior together.

### What assumptions changed
- The assumption that one more provider could be added with mostly copy-paste code did not hold cleanly; by the time Anthropic landed, shared provider helper extraction was the lower-risk path.
