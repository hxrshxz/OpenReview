# S04: Self-host path and final integration proof

**Goal:** Prove one real self-hostable OpenReview path that can boot with env config, expose operational inspection surfaces, receive GitHub webhooks, run reviews, and support the local CLI path end-to-end.
**Demo:** With a documented local self-host setup, start OpenReview, hit `/healthz`, replay a signed webhook over real HTTP, inspect persisted run/publication state, and run the local CLI review path from the same assembled system.

## Must-Haves

- One clear self-host runtime path exists with executable startup/build commands and env-file based configuration. (R010)
- Operational inspection surfaces (`/healthz`, `inspect:runs`, verify scripts, structured logs) are available without reading backend code. (R009)
- The final proof exercises both the hosted GitHub entrypoint and the local CLI entrypoint from the assembled system. (R009, R010)

## Proof Level

- This slice proves: operational
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/integration/s04-self-host-runtime.test.ts`
- `npm run verify:m001` — starts the real server, replays a signed webhook over HTTP, inspects persisted state, and exercises the local CLI path.
- `docs/uat/s04-self-host-and-final-proof.md` manual proof — follow the documented self-host path, confirm health/readiness, send a real/sandbox webhook, inspect local state, and run the CLI against a local repo.

## Observability / Diagnostics

- Runtime signals: structured startup/runtime logs, explicit startup/config failures, review-run events, and persisted run/publication state.
- Inspection surfaces: `/healthz`, `npm run inspect:runs`, `npm run verify:m001`, and the self-host docs.
- Failure visibility: startup/config errors, HTTP webhook failures, and CLI execution failures remain explicit through exit codes, log events, or persisted state.
- Redaction constraints: never log webhook secrets, private keys, installation tokens, or provider API keys.

## Integration Closure

- Upstream surfaces consumed: all S01–S03 runtime, publication, repo-policy, and CLI behavior.
- New wiring introduced in this slice: executable server start path, self-host packaging artifacts, and final milestone verification/documentation.
- What remains before the milestone is truly usable end-to-end: nothing inside M001 once this slice is complete.

## Tasks

- [x] **T01: Add S04 runtime/deployment contracts and scaffolding** `est:45m`
  - Why: S04 needs explicit operational proof targets before changing startup and packaging behavior.
  - Files: `tests/integration/s04-self-host-runtime.test.ts`, `package.json`, `.env.example`
  - Do: Add the named S04 integration contract for runtime boot/health/self-host inspection and add the smallest package/config scaffolding so the slice has executable proof targets.
  - Verify: `npm test -- tests/integration/s04-self-host-runtime.test.ts` (expected red assertions only)
  - Done when: The S04 runtime contract executes cleanly and fails only on missing self-host/final-proof behavior.
- [x] **T02: Harden the executable server start path and self-host packaging** `est:1h`
  - Why: The repo already has runtime composition; S04 needs a real start/build path and one supported packaging/deployment shape.
  - Files: `src/http/server.ts`, `package.json`, `.env.example`, `Dockerfile`, `docker-compose.yml`
  - Do: Make the server directly executable, add build/start scripts, add env-example documentation, and add one minimal supported self-host packaging path.
  - Verify: `npm test -- tests/integration/s04-self-host-runtime.test.ts && npm run typecheck`
  - Done when: The server can be started through the documented path and the runtime contract turns green.
- [ ] **T03: Add the final integrated milestone verify flow** `est:1h`
  - Why: M001 only closes when the assembled hosted + local system is proven in one operational script.
  - Files: `scripts/verify-m001.ts`, `package.json`, `scripts/inspect-runs.ts`
  - Do: Add the final milestone verify command that starts the real server, exercises `/healthz`, posts a signed webhook over HTTP, inspects persisted state, and runs the local CLI path.
  - Verify: `npm run verify:m001`
  - Done when: The milestone verify command proves both runtime entrypoints from the assembled system.
- [ ] **T04: Document the self-host path and final manual proof** `est:45m`
  - Why: M001 needs a truthful manual operational proof path, not only automation.
  - Files: `docs/uat/s04-self-host-and-final-proof.md`, `.gsd/PROJECT.md`, `.gsd/STATE.md`
  - Do: Document the supported self-host flow and final integrated proof checklist, then update project state artifacts for milestone closure.
  - Verify: Follow `docs/uat/s04-self-host-and-final-proof.md` and confirm it matches the working runtime/scripts.
  - Done when: A future agent or user can follow the S04 doc to boot, inspect, and prove the assembled M001 system honestly.

## Files Likely Touched

- `src/http/server.ts`
- `package.json`
- `.env.example`
- `Dockerfile`
- `docker-compose.yml`
- `scripts/verify-m001.ts`
- `tests/integration/s04-self-host-runtime.test.ts`
- `docs/uat/s04-self-host-and-final-proof.md`
