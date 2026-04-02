# S02: Inline findings, commands, and repo controls

**Goal:** Prove that OpenReview can turn canonical findings into GitHub inline review comments, shape reviews with repo instructions/path controls, and respond to basic PR comment commands without breaking the stable summary/check lifecycle from S01.
**Demo:** On a sandbox repository with OpenReview installed, a pull request with repo config produces inline bug/risk comments plus the existing summary/check, and a maintainer can post a basic PR command to rerun or focus the review without creating duplicate summary/check surfaces.

## Must-Haves

- Repo instructions and basic controls (path scope, trigger behavior, practical limits) shape the review request before provider execution. (R008)
- Actionable findings that map to the current PR diff are published as GitHub-visible inline review comments while the stable summary/check surfaces remain intact. (R006)
- Automatic/manual/command-triggered reruns flow through one orchestration path and publish visible results without duplicating the stable summary/check surfaces. (R007)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts`
- `npm run verify:s02` — replays signed PR and PR-comment fixtures through the composed runtime with mocked GitHub/OpenRouter adapters and asserts repo-policy shaping, inline publication, and stable rerun behavior.
- `docs/uat/s02-inline-findings-commands-controls.md` manual sandbox proof — install the app on a sandbox repo, add repo config, open/update a PR, confirm inline comments + stable summary/check publication, then issue a PR command and confirm the rerun behavior matches the documented control surface.

## Observability / Diagnostics

- Runtime signals: structured run logs include trigger source (`automatic|manual|command`), repo-policy summary, inline publication counts, and stable redacted error codes for config/mapping/command failures.
- Inspection surfaces: `npm run inspect:runs`, any slice-specific verify script output, persisted SQLite run/publication rows, and GitHub-visible inline comment + summary/check state.
- Failure visibility: unmapped inline findings, invalid commands, repo-config parse errors, and policy-filtered findings become explicit stored/public diagnostics rather than silent drops.
- Redaction constraints: never log webhook secrets, installation tokens, OpenRouter keys, or raw repository secrets from config files.

## Integration Closure

- Upstream surfaces consumed: S01 review engine/provider contracts, GitHub App webhook/runtime wiring, SQLite-backed run/publication state, and GitHub check/summary publication flow.
- New wiring introduced in this slice: repo config loader/policy shaper, diff-position mapping + inline comment publisher, PR command parser/handler, and command-triggered rerun composition.
- What remains before the milestone is truly usable end-to-end: local CLI parity in S03 and self-host/final integration proof in S04.

## Tasks

- [x] **T01: Add S02 contract tests and repo-policy scaffolding** `est:45m`
  - Why: S02 adds three new user-visible seams at once; the slice needs explicit failing tests and a small config/policy scaffold before implementation starts.
  - Files: `tests/config/repo-config.test.ts`, `tests/github/inline-publisher.test.ts`, `tests/github/command-handler.test.ts`, `tests/integration/s02-inline-review-flow.test.ts`
  - Do: Add named S02 tests for repo config parsing/effective policy shaping, inline finding publication behavior, command parsing/rerun behavior, and composed runtime expectations; add the smallest scaffolding files needed so tests fail on missing slice behavior rather than missing imports or setup errors.
  - Verify: `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts` (expected red assertions for unimplemented S02 behavior)
  - Done when: The S02 test files execute cleanly and failures describe missing repo-controls/inline-command behavior instead of bootstrap problems.
- [x] **T02: Implement repo config loading and policy-aware review shaping** `est:1h`
  - Why: Repo instructions and controls must shape the request before provider execution or S02 cannot truthfully claim repo-aware review behavior.
  - Files: `src/config/repo-config.ts`, `src/github/repo-config.ts`, `src/review/contracts.ts`, `src/review/prompt.ts`, `src/github/review-request.ts`
  - Do: Define the first repo config schema, load it from the repository through the installation-scoped GitHub client, normalize path/trigger/limit controls into the canonical review request, and update prompt shaping so instructions/policy affect the model input deterministically.
  - Verify: `npm test -- tests/config/repo-config.test.ts tests/integration/s02-inline-review-flow.test.ts`
  - Done when: Effective repo policy is parsed, validated, and visible in the shaped review request used by the runtime/tests.
- [x] **T03: Publish inline findings with diff mapping and persisted diagnostics** `est:1h`
  - Why: S02’s review-output claim depends on real inline comments, not only the summary/check surfaces already proven in S01.
  - Files: `src/github/app-client.ts`, `src/github/diff-mapper.ts`, `src/github/publisher.ts`, `src/storage/sqlite.ts`, `tests/github/inline-publisher.test.ts`
  - Do: Add the narrow GitHub client methods needed for inline comment publication, implement deterministic finding-to-diff mapping, publish inline comments for actionable findings, and persist mapping/publication diagnostics without breaking the stable summary/check lifecycle.
  - Verify: `npm test -- tests/github/inline-publisher.test.ts tests/integration/s02-inline-review-flow.test.ts`
  - Done when: Mappable findings become GitHub-visible inline comments, unmappable findings degrade explicitly, and summary/check reuse still works across reruns.
- [ ] **T04: Handle PR commands, compose reruns, and prove the slice** `est:1h`
  - Why: S02 is only integrated when a maintainer can issue a basic PR command and see the same repo-aware review pipeline rerun without publication spam.
  - Files: `src/github/command-handler.ts`, `src/jobs/review-runner.ts`, `src/http/server.ts`, `scripts/verify-s02.ts`, `docs/uat/s02-inline-findings-commands-controls.md`
  - Do: Parse a minimal PR command set, route commands into the shared run path with trigger metadata, extend the composed runtime/verify script to replay comment-command fixtures, and document the manual sandbox proof for inline comments plus command-triggered reruns.
  - Verify: `npm test -- tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts && npm run verify:s02`
  - Done when: Automatic and command-triggered reruns use one orchestration path, GitHub surfaces stay stable, and the sandbox UAT checklist can truthfully prove the behavior.

## Files Likely Touched

- `src/config/repo-config.ts`
- `src/github/repo-config.ts`
- `src/github/app-client.ts`
- `src/github/diff-mapper.ts`
- `src/github/publisher.ts`
- `src/github/command-handler.ts`
- `src/github/webhook-handler.ts`
- `src/jobs/review-runner.ts`
- `src/review/contracts.ts`
- `src/review/prompt.ts`
- `src/storage/sqlite.ts`
- `src/http/server.ts`
- `scripts/verify-s02.ts`
- `tests/config/repo-config.test.ts`
- `tests/github/inline-publisher.test.ts`
- `tests/github/command-handler.test.ts`
- `tests/integration/s02-inline-review-flow.test.ts`
- `docs/uat/s02-inline-findings-commands-controls.md`
