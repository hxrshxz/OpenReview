# S01: Provider selection and normalized adapter contract

**Goal:** Introduce one provider-selection/config boundary that both the hosted runtime and local CLI use so OpenReview can switch between OpenRouter and an OpenAI-compatible provider path without changing the review contract.
**Demo:** Run the composed runtime and CLI through OpenRouter and an OpenAI-compatible provider fixture path using one selected provider contract, then inspect persisted diagnostics to confirm which provider/model handled each run.

## Must-Haves

- One normalized provider-selection contract is shared by `src/http/server.ts` and `src/cli/main.ts`. (R004, R005)
- OpenRouter keeps working while at least one additional provider path can execute through the same review engine and runtime flow. (R005, R021)
- Provider config and request failures remain canonical, inspectable, and redacted. (R004, R021)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: no

## Verification

- `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/integration/m003-s01-provider-selection.test.ts`
- `npm run verify:m003-s01` — starts the composed runtime with provider fixtures, exercises GitHub + CLI paths through both selected providers, and asserts persisted diagnostics and redaction behavior.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: structured run logs include selected provider and model for completed or failed reviews.
- Inspection surfaces: `npm run inspect:runs`, `npm run verify:m003-s01`, and persisted review diagnostics remain the primary inspection path.
- Failure visibility: invalid provider config and request failures surface through stable error codes instead of raw upstream exceptions.
- Redaction constraints: no raw provider secrets, tokens, or auth headers appear in logs, persisted state, or rendered outputs.

## Integration Closure

- Upstream surfaces consumed: `src/review/contracts.ts`, `src/review/review-engine.ts`, `src/http/server.ts`, `src/cli/main.ts`, `src/config/env.ts`, and existing `inspect:runs` persistence.
- New wiring introduced in this slice: provider-aware env parsing plus one shared provider factory/registry used by both entrypoints.
- What remains before the milestone is truly usable end-to-end: native non-OpenAI-compatible provider support, self-host packaging hardening, and final multi-provider deployment proof.

## Tasks

- [x] **T01: Add failing contracts for provider selection and conditional env validation** `est:45m`
  - Why: The slice needs explicit proof targets before provider wiring is generalized.
  - Files: `tests/config/provider-config.test.ts`, `tests/review/provider-factory.test.ts`, `tests/integration/m003-s01-provider-selection.test.ts`, `tests/support/env.ts`
  - Do: Add failing tests covering provider selection, provider-specific env validation, OpenRouter backward compatibility, and composed runtime/CLI behavior for two provider paths; keep failures localized to the missing provider factory/config work.
  - Verify: `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/integration/m003-s01-provider-selection.test.ts`
  - Done when: The new contracts execute cleanly and point at missing provider-selection/config behavior rather than unrelated failures.
- [x] **T02: Implement the provider factory and OpenAI-compatible adapter path** `est:1h30m`
  - Why: The core slice outcome is one reusable provider-construction seam shared by the server and CLI.
  - Files: `src/config/env.ts`, `src/http/server.ts`, `src/cli/main.ts`, `src/review/openrouter-provider.ts`, `src/review/provider-factory.ts`, `src/review/openai-compatible-provider.ts`
  - Do: Introduce provider-aware env parsing, add a shared provider factory/registry, preserve OpenRouter behavior, implement one OpenAI-compatible adapter path, and wire both entrypoints through the new seam without changing the review-engine contract.
  - Verify: `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/integration/m003-s01-provider-selection.test.ts && npm run typecheck`
  - Done when: The runtime and CLI select the configured provider through one shared factory and all new contracts pass.
- [x] **T03: Add the composed verify surface for multi-provider selection** `est:45m`
  - Why: Future agents need one command that proves the slice instead of reconstructing the setup manually.
  - Files: `scripts/verify-m003-s01.ts`, `package.json`, `docs/uat/m003-s01-provider-selection.md`
  - Do: Add a slice-level verify command and concise UAT doc that exercise both selected provider paths, confirm persisted diagnostics, and check that failures remain redacted.
  - Verify: `npm run verify:m003-s01`
  - Done when: The slice can be proven from one command and one truthful manual path.

## Files Likely Touched

- `src/config/env.ts`
- `src/http/server.ts`
- `src/cli/main.ts`
- `src/review/openrouter-provider.ts`
- `src/review/provider-factory.ts`
- `src/review/openai-compatible-provider.ts`
- `tests/config/provider-config.test.ts`
- `tests/review/provider-factory.test.ts`
- `tests/integration/m003-s01-provider-selection.test.ts`
- `tests/support/env.ts`
- `scripts/verify-m003-s01.ts`
- `docs/uat/m003-s01-provider-selection.md`
- `package.json`
