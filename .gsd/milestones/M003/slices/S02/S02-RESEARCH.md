# S02 Research — Native provider adapters and failure normalization

**Milestone:** M003  
**Slice:** S02 — Native provider adapters and failure normalization  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Add the first native non-OpenAI-compatible provider adapter through the shared provider factory from S01 while preserving canonical review/publication behavior and redacted diagnostics.

## Executive recommendation

Use **Anthropic** as the first native provider.

Anthropic is the cleanest next step after S01 because it gives OpenReview a clearly different native API surface (`/v1/messages`, `x-api-key`, `anthropic-version`, content blocks, `input_tokens`/`output_tokens`) without forcing a much larger transport or SDK integration. That makes it the best proof that the provider abstraction is real rather than just “OpenAI-compatible with different URLs.”

Implement the adapter with raw `fetch`, not an SDK. That matches the existing provider style, keeps the verification surface tight, and avoids dependency churn. The key is to normalize Anthropic’s native response shape back into the existing `ReviewResult` + diagnostics contract so the review engine, publisher, inspection scripts, and CLI renderer stay unchanged.

## Key findings

- `src/review/provider-factory.ts` is now the only provider-selection seam; S02 should keep all new branching behind it.
- `src/config/env.ts` already supports conditional provider validation; Anthropic can be added cleanly with `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, and an optional version/base URL override.
- `src/review/openrouter-provider.ts` and `src/review/openai-compatible-provider.ts` duplicate diagnostics/content parsing helpers. A small shared provider-helper module is now justified if Anthropic is added.
- Current diagnostics surfaces (`inspect:runs`, CLI output, GitHub summary/check text, structured `review_run.*` logs) are already the right observability targets; the adapter should feed them, not bypass them.

## Existing code and patterns

- `src/review/provider-factory.ts` — authoritative provider-selection seam to extend for Anthropic.
- `src/config/env.ts` — provider-aware env validation; extend conditionally, do not make Anthropic vars globally required.
- `src/review/openrouter-provider.ts` — current native fetch adapter style and canonical result normalization pattern.
- `src/review/openai-compatible-provider.ts` — shared-provider-factory-compatible adapter pattern already proven in S01.
- `tests/review/openrouter-provider.test.ts` and `tests/review/provider-factory.test.ts` — exact test shape to mirror for Anthropic.
- `tests/integration/m003-s01-provider-selection.test.ts` and `scripts/verify-m003-s01.ts` — composed runtime/CLI verification pattern to extend.

## Constraints

- Keep provider-specific logic out of `src/http/server.ts`, `src/cli/main.ts`, the publisher, and the review engine.
- Preserve canonical `ReviewResult` outcomes: malformed provider output must degrade to `neutral`; request/config failures must be `failure`.
- Never persist or render raw API keys, auth headers, or provider-native payloads in diagnostics.
- OpenRouter must remain the default provider after Anthropic is added.

## Common pitfalls

- Treating Anthropic like an OpenAI-compatible chat-completions provider instead of a distinct native messages API.
- Making `ANTHROPIC_*` variables globally required instead of only when `OPENREVIEW_PROVIDER=anthropic`.
- Allowing provider-specific failure text to leak beyond diagnostics warnings instead of preserving canonical `errorCode` and `message` values.
- Copy-pasting a third full set of diagnostics/content helpers when a small shared helper extraction is now the lower-maintenance choice.

## Open risks

- Anthropic content arrays can contain non-text blocks; the adapter should explicitly extract only text content and degrade cleanly when no usable text is present.
- If helper extraction is too broad, S02 can turn into refactor churn instead of a bounded provider slice.

## Sources

- Current OpenReview provider/config/runtime seams in `src/config/env.ts`, `src/review/provider-factory.ts`, `src/review/openrouter-provider.ts`, and `src/review/openai-compatible-provider.ts`.
- Anthropic Messages API docs via Context7 (`/anthropics/anthropic-sdk-typescript`) for `/v1/messages`, `max_tokens`, content blocks, and token usage behavior.
- Parallel scout/researcher/worker subagent passes run on 2026-04-02 against the current repository state.
