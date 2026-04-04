# S04: Final multi-provider deployment proof

**Goal:** Prove the assembled M003 system from a fresh compose-based self-host deployment by running the same review loop through OpenRouter, an OpenAI-compatible profile, and Anthropic while preserving truthful readiness, config inspection, persisted-state inspection, and CLI parity.
**Demo:** From one repeatable proof path, boot a fresh deployment per provider profile, deliver a signed webhook, confirm persisted run/publication diagnostics, run the local CLI against a fixture repo with the same provider profile, and show that `/readyz`, `/configz`, `inspect:config`, and `inspect:runs` stay authoritative and redacted throughout.

## Must-Haves

- The final proof exercises the same review contract through OpenRouter, one OpenAI-compatible provider path, and Anthropic from the supported compose-based self-host boundary. (R004, R005, R010, R021)
- The proof covers both hosted webhook execution and local CLI execution, with provider/model diagnostics and persisted state remaining inspectable through the canonical surfaces. (R004, R005, R010)
- One slice verify command, one milestone verify command, and one concise UAT path exist, and none of them require live external provider APIs to pass. (R010, R021)

## Proof Level

- This slice proves: final-assembly
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/integration/m003-s04-multi-provider-deployment-proof.test.ts`
- `npm run verify:m003-s04` — boots fresh compose-backed deployments for OpenRouter, OpenAI-compatible, and Anthropic profiles; drives signed webhook + CLI proofs; and asserts readiness/config/state inspection plus redaction behavior.
- `npm run verify:m003` — replays the milestone proof chain, ending with the final assembled deployment proof.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: structured `review_run.started`, `review_run.completed`, and `review_run.failed` logs continue to emit provider, model, phase, and stable error codes across every provider profile.
- Inspection surfaces: `/healthz`, `/readyz`, `/configz`, `npm run inspect:config`, `npm run inspect:runs`, `npm run verify:m003-s04`, and `npm run verify:m003` remain the authoritative debug surfaces.
- Failure visibility: the verify flow must fail with the provider profile and failing phase (boot, webhook, publish, CLI, or inspection) while preserving canonical `errorCode` diagnostics instead of raw upstream exceptions.
- Redaction constraints: no provider API keys, GitHub private keys, webhook secrets, auth headers, or inactive-provider credentials may appear in logs, config inspection, persisted state, or CLI output.

## Integration Closure

- Upstream surfaces consumed: `src/config/env.ts`, `src/review/provider-factory.ts`, provider adapters, `src/http/server.ts`, `src/cli/main.ts`, `src/http/runtime-inspection.ts`, `docker-compose.yml`, `scripts/inspect-config.ts`, `scripts/inspect-runs.ts`, and `tests/support/git-fixture.ts`.
- New wiring introduced in this slice: deterministic multi-provider fixture/harness support for the compose path, final-assembly integration coverage, and milestone-level verification/UAT entrypoints.
- What remains before the milestone is truly usable end-to-end: nothing inside M003 once this slice passes; follow-on work belongs to the next milestone.

## Main Implementation Risks

- OpenRouter currently uses a fixed upstream URL, so the final self-host proof may need a safe override seam or local fixture topology to avoid depending on live external APIs.
- Container-to-fixture networking can become flaky if the compose stack cannot reach provider fixtures predictably across Linux host environments.
- Cross-profile state contamination can make diagnostics misleading unless each provider proof uses isolated env/data paths and explicit inspection assertions.
- Redaction can regress when multiple provider credential sets are present together; the final proof must verify both active and inactive provider secrets stay hidden.

## Tasks

- [x] **T01: Add failing final-assembly contracts for multi-provider self-host proof** `est:45m`
  - Why: S04 needs one explicit proof target for the fully assembled milestone before any last-mile wiring changes land.
  - Files: `tests/integration/m003-s04-multi-provider-deployment-proof.test.ts`, `tests/support/env.ts`, `tests/support/git-fixture.ts`
  - Do: Add a failing integration test that boots the assembled runtime against fresh provider profiles, exercises signed webhook and local CLI flows, and asserts provider/model diagnostics, persisted run/publication state, readiness/config inspection, and redaction across OpenRouter, OpenAI-compatible, and Anthropic paths.
  - Verify: `npm test -- tests/integration/m003-s04-multi-provider-deployment-proof.test.ts`
  - Done when: The failure points isolate missing final-assembly seams or deterministic fixture support rather than unrelated regressions.
- [x] **T02: Implement deterministic compose-safe multi-provider proof wiring** `est:1h45m`
  - Why: The final slice succeeds only if the supported self-host path can prove multiple providers end-to-end without relying on live upstream systems.
  - Files: `src/config/env.ts`, `src/review/openrouter-provider.ts`, `src/http/runtime-inspection.ts`, `docker-compose.yml`, `.env.example`, `scripts/support/provider-fixture-server.ts`
  - Do: Add the smallest safe provider-fixture/config seams needed to run OpenRouter, OpenAI-compatible, and Anthropic through the compose deployment with local deterministic upstream fixtures; keep provider selection centralized in the existing factory, keep inspection surfaces truthful, and preserve full secret redaction for active and inactive credentials.
  - Verify: `npm test -- tests/integration/m003-s04-multi-provider-deployment-proof.test.ts && npm run typecheck`
  - Done when: A fresh deployment can execute webhook + CLI proofs for each provider profile using only local fixture infrastructure and canonical inspection signals.
- [x] **T03: Add the final verify commands and truthful UAT proof path** `est:1h`
  - Why: The milestone definition of done requires one exact command path and one manual path that future agents can rerun without reconstructing setup details.
  - Files: `scripts/verify-m003-s04.ts`, `scripts/verify-m003.ts`, `package.json`, `docs/uat/m003-s04-multi-provider-deployment-proof.md`
  - Do: Add the slice verify script that orchestrates the full multi-provider deployment proof, add a milestone-level proof entrypoint strategy, and write a concise manual UAT doc covering compose bootstrap, signed webhook delivery, inspection, CLI parity, and pass/fail expectations.
  - Verify: `npm run verify:m003-s04`
  - Done when: One command proves the full slice assembly and one doc describes a truthful human rerun path without hidden steps.

## Files Likely Touched

- `tests/integration/m003-s04-multi-provider-deployment-proof.test.ts`
- `tests/support/env.ts`
- `tests/support/git-fixture.ts`
- `src/config/env.ts`
- `src/review/openrouter-provider.ts`
- `src/http/runtime-inspection.ts`
- `docker-compose.yml`
- `.env.example`
- `scripts/support/provider-fixture-server.ts`
- `scripts/verify-m003-s04.ts`
- `scripts/verify-m003.ts`
- `docs/uat/m003-s04-multi-provider-deployment-proof.md`
- `package.json`
