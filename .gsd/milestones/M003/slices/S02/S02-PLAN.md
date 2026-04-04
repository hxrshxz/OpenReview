# S02: Native provider adapters and failure normalization

**Goal:** Add Anthropic as the first native non-OpenAI-compatible provider through the shared provider factory while preserving canonical review outcomes, redacted diagnostics, and stable GitHub/CLI behavior.
**Demo:** Run the hosted runtime and local CLI through Anthropic; successful, degraded, and failed runs still produce the same OpenReview review contract and publication behavior, with diagnostics showing `provider=anthropic` and the selected model.

## Must-Haves

- Anthropic is selectable only through the shared provider factory introduced in S01. (R005, R021)
- Anthropic config, request failures, and malformed output normalize into the same canonical diagnostics/publication contract used by existing providers. (R004, R021)
- Hosted and CLI paths can both execute with Anthropic without provider-specific branching outside the adapter/factory/config seam. (R004, R005, R021)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: no

## Verification

- `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/review/anthropic-provider.test.ts tests/integration/m003-s02-anthropic-provider.test.ts`
- `npm run verify:m003-s02` — exercises hosted + CLI Anthropic paths plus degraded/failure normalization and redaction behavior.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: structured run logs continue to emit provider/model and stable error codes for Anthropic runs.
- Inspection surfaces: `npm run inspect:runs`, `npm run verify:m003-s02`, CLI diagnostics output, and GitHub-visible summary/check output remain authoritative.
- Failure visibility: Anthropic config failures, HTTP failures, and malformed-output degradation all surface through canonical diagnostics instead of raw upstream exceptions.
- Redaction constraints: no raw `ANTHROPIC_API_KEY`, auth headers, or native response bodies appear in logs, persisted state, CLI output, or publisher surfaces.

## Integration Closure

- Upstream surfaces consumed: `src/config/env.ts`, `src/review/provider-factory.ts`, existing review engine/provider contracts, `src/http/server.ts`, `src/cli/main.ts`, publisher/runtime persistence, and S01 verification patterns.
- New wiring introduced in this slice: Anthropic env/config support, Anthropic adapter implementation, and shared provider-helper extraction if needed to keep diagnostics normalization consistent.
- What remains before the milestone is truly usable end-to-end: self-host packaging/readiness hardening in S03 and final multi-provider deployment proof in S04.

## Tasks

- [x] **T01: Add failing Anthropic contracts and provider-selection coverage** `est:45m`
  - Why: The native-provider slice needs explicit proof targets before runtime code changes land.
  - Files: `tests/config/provider-config.test.ts`, `tests/review/provider-factory.test.ts`, `tests/review/anthropic-provider.test.ts`, `tests/integration/m003-s02-anthropic-provider.test.ts`, `tests/support/env.ts`
  - Do: Add failing tests for Anthropic env validation, provider-factory selection, native response parsing, degraded/failure normalization, redaction, and composed hosted/CLI Anthropic execution.
  - Verify: `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/review/anthropic-provider.test.ts tests/integration/m003-s02-anthropic-provider.test.ts`
  - Done when: The test failures localize missing Anthropic config/adapter behavior without unrelated regressions.
- [x] **T02: Implement the Anthropic adapter and normalize native failures** `est:1h30m`
  - Why: The slice exists to prove the abstraction can handle a truly native provider shape.
  - Files: `src/config/env.ts`, `src/review/provider-factory.ts`, `src/review/anthropic-provider.ts`, `src/review/provider-helpers.ts`, `.env.example`
  - Do: Extend provider-aware env parsing for Anthropic, implement the native `/v1/messages` fetch adapter, normalize content/usage/failure diagnostics, and extract only the smallest shared helper code needed to keep provider normalization consistent.
  - Verify: `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/review/anthropic-provider.test.ts tests/integration/m003-s02-anthropic-provider.test.ts && npm run typecheck`
  - Done when: Anthropic runs through the shared factory, emits canonical results, and no provider-specific behavior leaks outside the adapter boundary.
- [x] **T03: Add the slice verify flow and manual proof surface** `est:45m`
  - Why: Future agents need one composed proof command and one truthful doc path for Anthropic support.
  - Files: `scripts/verify-m003-s02.ts`, `package.json`, `docs/uat/m003-s02-anthropic-provider.md`
  - Do: Add the slice-level verify script and UAT doc covering hosted + CLI Anthropic flows, degraded/failure normalization, inspection surfaces, and redaction expectations.
  - Verify: `npm run verify:m003-s02`
  - Done when: Anthropic support can be proven from one command and one concise manual path.

## Files Likely Touched

- `src/config/env.ts`
- `src/review/provider-factory.ts`
- `src/review/anthropic-provider.ts`
- `src/review/provider-helpers.ts`
- `.env.example`
- `tests/config/provider-config.test.ts`
- `tests/review/provider-factory.test.ts`
- `tests/review/anthropic-provider.test.ts`
- `tests/integration/m003-s02-anthropic-provider.test.ts`
- `tests/support/env.ts`
- `scripts/verify-m003-s02.ts`
- `docs/uat/m003-s02-anthropic-provider.md`
- `package.json`
