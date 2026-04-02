---
estimated_steps: 5
estimated_files: 7
---

# T02: Implement the typed review engine and OpenRouter adapter

**Slice:** S01 — GitHub App review loop
**Milestone:** M001

## Description

Define the shared review boundary for OpenReview and make the first real provider path usable. This task turns the contract-related tests green by adding `ReviewRequest` / `ReviewResult`, schema validation, the constrained bug/risk prompt, and an OpenRouter-backed provider that reads BYOK credentials from env and emits normalized diagnostics.

## Steps

1. Add `src/review/contracts.ts` and `src/review/schema.ts` for the canonical `ReviewRequest` / `ReviewResult` types plus runtime validation/parsing helpers.
2. Add `src/review/prompt.ts` with the S01 bug/risk review instructions and output contract that the provider must satisfy.
3. Implement `src/review/openrouter-provider.ts` with a narrow provider interface, OpenRouter chat-completions call path, model selection, timeout/retry defaults, and secret-redacted diagnostics.
4. Implement `src/review/review-engine.ts` so GitHub and the future CLI can reuse one entrypoint that prompts, validates, normalizes, and returns a `ReviewResult`.
5. Green `tests/review/review-engine.test.ts` and add `tests/review/openrouter-provider.test.ts` covering success, malformed output degradation, and missing `OPENROUTER_API_KEY` behavior.

## Must-Haves

- [ ] The shared review engine exposes a canonical `ReviewRequest` / `ReviewResult` contract that is validated before any GitHub publication step.
- [ ] The OpenRouter provider path uses env-supplied BYOK credentials and surfaces redacted diagnostics for config or response failures.

## Verification

- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts`
- Confirm the test suite asserts `status`, `findings`, and `diagnostics` behavior for both valid and degraded provider responses.

## Observability Impact

- Signals added/changed: normalized review diagnostics including provider name, model, latency/usage fields, warnings, and stable redacted error codes.
- How a future agent inspects this: run the review-engine/provider tests or inspect the returned `ReviewResult.diagnostics` payload.
- Failure state exposed: provider/config/parse failures become explicit `ReviewResult` states instead of implicit thrown exceptions.

## Inputs

- `package.json` and `vitest.config.ts` — test/runtime scaffolding created in T01.
- `tests/review/review-engine.test.ts` — the failing contract assertions that this task must turn green.

## Expected Output

- `src/review/contracts.ts`, `src/review/schema.ts`, `src/review/openrouter-provider.ts`, `src/review/review-engine.ts` — the reusable review boundary and first live provider path.
- `tests/review/openrouter-provider.test.ts` — provider-specific verification that keeps R004/R005 locked as the slice grows.
