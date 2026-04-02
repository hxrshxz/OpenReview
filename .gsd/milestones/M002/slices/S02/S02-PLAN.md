# S02: Focused commands and effective repo controls

**Goal:** Prove that maintainers can issue focused review commands that change effective review scope through the shared runtime path while the resulting policy and scope remain explicit and inspectable.
**Demo:** On a sandbox PR, post a focused command such as `/openreview review path src/github/**`; OpenReview reruns through the same lifecycle-safe flow, updates the stable GitHub surfaces, and makes the effective focused scope visible in review output and diagnostics.

## Must-Haves

- Focused commands change review scope through the same shared orchestration path as automatic reviews. (R007)
- Effective policy precedence between repo config and command-scoped overrides is explicit and inspectable. (R008)
- Focused reruns keep lifecycle-safe publication behavior from M002/S01. (R006, R009)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts`
- `npm run verify:m002-s02` — replays focused command fixtures through the composed runtime and asserts effective-scope visibility plus stable publication reuse.
- `docs/uat/m002-s02-focused-controls.md` manual sandbox proof — issue a focused PR command and confirm the rerun scope is visible and stable.

## Observability / Diagnostics

- Runtime signals: trigger source, command text, effective path scope, and policy precedence diagnostics.
- Inspection surfaces: `npm run inspect:runs`, `npm run verify:m002-s02`, persisted review request snapshots, and GitHub-visible summary/check text.
- Failure visibility: unsupported or conflicting focused commands become explicit diagnostics instead of silent fallback behavior.
- Redaction constraints: never log secrets while recording effective policy/scope details.

## Integration Closure

- Upstream surfaces consumed: M001 runtime, repo-policy loading, command path, and M002/S01 lifecycle reconciliation.
- New wiring introduced in this slice: explicit focused-command precedence and effective-scope rendering/diagnostics.
- What remains before the milestone is truly usable end-to-end: final repeated-flow diagnostics/trust proof in S03.

## Tasks

- [x] **T01: Add focused-command and effective-policy contracts** `est:45m`
  - Why: The command path exists, but M002/S02 needs explicit tests for precedence and scope visibility before behavior changes expand.
  - Files: `tests/github/focused-command.test.ts`, `tests/integration/m002-s02-focused-rerun.test.ts`
  - Do: Add failing contracts for focused command parsing/precedence, effective-scope visibility, and lifecycle-safe focused reruns.
  - Verify: `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts` (expected red assertions only)
  - Done when: The new tests execute cleanly and fail specifically on missing focused-policy behavior.
- [x] **T02: Implement effective-policy precedence and focused rerun shaping** `est:1h`
  - Why: This slice is about making focused commands meaningful and inspectable, not just parseable.
  - Files: `src/github/command-handler.ts`, `src/github/review-request.ts`, `src/http/server.ts`, `src/github/publisher.ts`
  - Do: Define and implement command-vs-repo-policy precedence, attach the effective scope to persisted requests and visible diagnostics, and keep the shared runtime path intact.
  - Verify: `npm test -- tests/github/focused-command.test.ts tests/integration/m002-s02-focused-rerun.test.ts`
  - Done when: Focused reruns shape review scope predictably and the effective policy is visible in the proof surfaces.
- [x] **T03: Add slice verify flow and sandbox proof** `est:45m`
  - Why: Focused rerun behavior must be proven outside unit assertions.
  - Files: `scripts/verify-m002-s02.ts`, `docs/uat/m002-s02-focused-controls.md`, `package.json`
  - Do: Add the verify command and manual proof doc for focused command behavior.
  - Verify: `npm run verify:m002-s02`
  - Done when: Future agents can prove focused rerun behavior with one command and one UAT doc.

## Files Likely Touched

- `src/github/command-handler.ts`
- `src/github/review-request.ts`
- `src/http/server.ts`
- `src/github/publisher.ts`
- `tests/github/focused-command.test.ts`
- `tests/integration/m002-s02-focused-rerun.test.ts`
- `scripts/verify-m002-s02.ts`
- `docs/uat/m002-s02-focused-controls.md`
- `package.json`
