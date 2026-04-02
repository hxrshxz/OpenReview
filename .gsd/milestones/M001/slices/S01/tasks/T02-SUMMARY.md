---
id: T02
parent: S01
milestone: M001
provides:
  - Canonical review request/result contracts, prompt shaping, and an OpenRouter-backed provider path with redacted degraded/failure diagnostics.
key_files:
  - src/review/contracts.ts
  - src/review/schema.ts
  - src/review/prompt.ts
  - src/review/openrouter-provider.ts
  - src/review/review-engine.ts
  - tests/review/review-engine.test.ts
  - tests/review/openrouter-provider.test.ts
key_decisions:
  - Normalize invalid request/config/request failures to explicit `failure` results and malformed model output to `neutral` degraded results instead of throwing through the shared review boundary.
patterns_established:
  - Validate canonical review inputs before provider execution, then re-validate provider outputs before publication or downstream consumption.
  - Attach provider/model/latency/usage/warning metadata through `ReviewResult.diagnostics` while keeping secrets out of error surfaces.
observability_surfaces:
  - `ReviewResult.diagnostics`
  - `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts`
  - `npm run typecheck`
duration: 25m
verification_result: passed
completed_at: 2026-04-02T09:33:33Z
blocker_discovered: false
---

# T02: Implement the typed review engine and OpenRouter adapter

**Added the canonical review contract, constrained bug/risk prompt, OpenRouter provider, and normalized degraded/failure diagnostics for shared review execution.**

## What Happened

Implemented the reusable review boundary under `src/review/`.

- Added `src/review/contracts.ts` for the canonical `ReviewRequest`, `ReviewResult`, finding, diagnostics, prompt, provider, and engine contracts.
- Added `src/review/schema.ts` with Zod-backed parsing for requests/results plus stable `ReviewSchemaError` codes for invalid request and invalid provider output paths.
- Added `src/review/prompt.ts` with the S01 bug/risk review instructions and strict JSON output contract.
- Added `src/review/openrouter-provider.ts` to call OpenRouter chat completions with BYOK env config, model selection, timeout/retry defaults, parsed usage metadata, and redacted config/request/response diagnostics.
- Replaced the T01 placeholder in `src/review/review-engine.ts` with the real engine path that validates requests, builds prompts, delegates to the provider, re-validates provider output, and converts malformed output into explicit degraded `ReviewResult` states.
- Expanded the review tests so the contract now locks success, invalid request handling, provider failure redaction, malformed output degradation, success diagnostics, and missing `OPENROUTER_API_KEY` behavior.

This turned the T02 review-engine/provider suite green while leaving the remaining slice failures isolated to the unimplemented T03/T04 GitHub orchestration and publication work.

## Verification

Passed:

- `npm run typecheck`
- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts`

Also reran slice-level verification to confirm remaining failures are still localized to later tasks:

- `npm test -- tests/review/review-engine.test.ts tests/review/openrouter-provider.test.ts tests/github/webhook-handler.test.ts tests/jobs/review-runner.test.ts tests/github/publisher.test.ts tests/integration/s01-review-loop.test.ts`
  - review-engine/provider tests passed
  - webhook-handler and webhook route assertions still fail for the expected T03/T04 missing implementation
- `npm run verify:s01`
  - still fails with the expected T04 placeholder `S01_VERIFY_NOT_IMPLEMENTED`

## Diagnostics

Future agents can inspect this task’s work through:

- `ReviewResult.diagnostics` for provider/model/latency/usage/warning/errorCode/message fields
- `tests/review/review-engine.test.ts` for boundary normalization expectations
- `tests/review/openrouter-provider.test.ts` for OpenRouter-specific config/success/degraded behavior

## Deviations

none

## Known Issues

- `src/github/webhook-handler.ts` remains a placeholder, so webhook-focused tests still fail until T03.
- `scripts/verify-s01.ts` remains a placeholder, so fixture replay verification still fails until T04.

## Files Created/Modified

- `src/review/contracts.ts` — canonical request/result, diagnostics, prompt, provider, and engine types/constants.
- `src/review/schema.ts` — runtime validation/parsing for review requests and results.
- `src/review/prompt.ts` — constrained S01 bug/risk review prompt and output contract.
- `src/review/openrouter-provider.ts` — OpenRouter chat-completions adapter with redacted diagnostics and usage normalization.
- `src/review/review-engine.ts` — shared review engine implementation and contract re-exports.
- `tests/review/review-engine.test.ts` — canonical engine behavior coverage for success and degraded/failure states.
- `tests/review/openrouter-provider.test.ts` — OpenRouter provider coverage for success, malformed output, and missing credential behavior.
- `.gsd/DECISIONS.md` — appended the shared review failure-normalization decision for downstream tasks.
