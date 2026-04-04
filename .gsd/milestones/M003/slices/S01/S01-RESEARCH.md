# S01 Research — Provider selection and normalized adapter contract

**Milestone:** M003  
**Slice:** S01 — Provider selection and normalized adapter contract  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Generalize the current OpenRouter-only runtime into a provider-selection path that both the GitHub server and local CLI can share without forking the review engine or leaking provider quirks across the codebase.

## Executive recommendation

Build S01 around a **provider factory + normalized config contract**, not around ad hoc conditionals inside `server.ts`, `main.ts`, or the review engine.

The current `ReviewProvider` boundary is already small and useful. The missing piece is everything around it: env parsing, provider selection, and adapter construction are still hard-coded to OpenRouter. S01 should keep the engine contract intact, introduce a single provider-selection/config layer, and prove that both the hosted runtime and CLI can switch between OpenRouter and one OpenAI-compatible provider path through the same runtime wiring.

## Key findings

- `src/config/env.ts` currently requires OpenRouter credentials unconditionally, which will block any multi-provider shape unless provider-specific validation becomes conditional.
- `src/http/server.ts` and `src/cli/main.ts` each construct `createOpenRouterProvider({ env })` directly; this is the main coupling to remove first.
- `src/review/openrouter-provider.ts` already contains the transport/retry/diagnostics pattern worth extracting into a provider-registry approach.
- Existing persisted diagnostics (`provider`, `model`, error code, warnings) and `inspect:runs` are strong enough to remain the primary inspection surface if provider selection is wired cleanly.

## Existing code and patterns

- `src/review/contracts.ts` — stable `ReviewProvider` and `ReviewResult` contracts; preserve this seam.
- `src/config/env.ts` — current env validation boundary; convert it from OpenRouter-only requirements into provider-aware validation.
- `src/http/server.ts` — server runtime composition point where provider construction should become indirect.
- `src/cli/main.ts` — CLI composition point that should consume the same provider factory as the server.
- `src/review/openrouter-provider.ts` — existing adapter implementation and diagnostics conventions to preserve while broadening support.
- `tests/support/env.ts` — current test env helper that will need provider-aware defaults to keep integration tests readable.

## Constraints

- Preserve the shared review-engine contract and keep provider-specific logic out of publication, webhook, and CLI rendering paths.
- Never require credentials for providers that are not selected.
- Do not leak raw API keys, auth headers, or provider response bodies into diagnostics, logs, or persisted state.
- Keep OpenRouter working unchanged while broadening the adapter boundary.

## Common pitfalls

- Requiring every provider's credentials in one flat env schema, which makes the system harder to configure and impossible to validate incrementally.
- Adding `if provider === ...` branches in both server and CLI composition, which recreates the same coupling in two entrypoints.
- Treating OpenAI-compatible support as a product-specific exception instead of a reusable transport/profile seam.

## Open risks

- OpenAI-compatible providers may differ in subtle response-shape or auth expectations even when they share a chat-completions surface.
- Backward compatibility with existing `OPENROUTER_*` env names must be preserved while introducing a more general provider contract.

## Sources

- Current provider/config/runtime code in `src/config/env.ts`, `src/http/server.ts`, `src/cli/main.ts`, `src/review/contracts.ts`, and `src/review/openrouter-provider.ts`.
- Existing verification and support seams in `tests/support/env.ts`, `tests/review/openrouter-provider.test.ts`, and `scripts/verify-m001.ts`.
