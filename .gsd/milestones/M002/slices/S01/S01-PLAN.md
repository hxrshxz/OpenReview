# S01: Review publication lifecycle and duplicate suppression

**Goal:** Prove that repeated PR updates and reruns reconcile summary/check/inline publication state instead of creating duplicate or stale GitHub review surfaces.
**Demo:** On a sandbox repo or deterministic fixture flow, update the same PR multiple times and trigger reruns; OpenReview updates the stable summary/check surfaces, supersedes stale inline comments appropriately, and keeps lifecycle diagnostics inspectable.

## Must-Haves

- Repeated reviews on the same PR do not multiply stable summary/check surfaces. (R006, R009)
- Inline publication lifecycle is reconciled across reruns and new head SHAs, with explicit diagnostics for anything that cannot be updated/cleaned up cleanly. (R006, R009)
- Publication reconciliation remains inspectable through persisted state and verify/test surfaces. (R009)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts`
- `npm run verify:m002-s01` — replays repeated PR update/rerun fixtures through the composed runtime and asserts publication reconciliation state.
- `docs/uat/m002-s01-review-lifecycle.md` manual sandbox proof — update and rerun a PR repeatedly and confirm summary/check stability plus inline lifecycle hygiene.

## Observability / Diagnostics

- Runtime signals: publication reconciliation events with prior/new publication ids, reconciliation action, and stable error codes.
- Inspection surfaces: `npm run inspect:runs`, `npm run verify:m002-s01`, persisted publication state, and GitHub-visible review surfaces.
- Failure visibility: stale inline comment cleanup failures, supersession state, and reconciliation errors remain explicit in persisted diagnostics.
- Redaction constraints: never log secrets or raw provider credentials while recording lifecycle state.

## Integration Closure

- Upstream surfaces consumed: completed M001 runtime, publisher, SQLite state, and command/repo-policy flows.
- New wiring introduced in this slice: publication reconciliation rules and any additional state needed to make repeated review behavior stable.
- What remains before the milestone is truly usable end-to-end: focused commands/effective controls in S02 and final repeated-flow trust proof in S03.

## Tasks

- [x] **T01: Add M002/S01 lifecycle contracts and scaffolding** `est:45m`
  - Why: The repeated-review lifecycle needs explicit tests before changing reconciliation behavior.
  - Files: `tests/github/review-lifecycle.test.ts`, `tests/integration/m002-s01-review-lifecycle.test.ts`
  - Do: Add failing contracts for repeated PR updates, reruns, stale inline publication cleanup, and persisted reconciliation diagnostics; add only the smallest scaffolding needed so tests fail cleanly on missing slice behavior.
  - Verify: `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts` (expected red assertions only)
  - Done when: The new lifecycle suite runs cleanly and failures describe missing reconciliation behavior instead of setup noise.
- [x] **T02: Implement publication reconciliation state and behavior** `est:1h`
  - Why: This slice exists to make repeated PR review behavior stable and inspectable.
  - Files: `src/github/publisher.ts`, `src/storage/sqlite.ts`, `src/http/server.ts`
  - Do: Extend publication state, reconcile/supersede stale inline outputs across reruns and new head SHAs, and persist explicit lifecycle diagnostics.
  - Verify: `npm test -- tests/github/review-lifecycle.test.ts tests/integration/m002-s01-review-lifecycle.test.ts`
  - Done when: Repeated review flows no longer spam duplicate/stale surfaces in the contract suite.
- [x] **T03: Add slice verify flow and sandbox proof** `est:45m`
  - Why: The slice only closes when the repeated-review lifecycle can be proven outside unit assertions.
  - Files: `scripts/verify-m002-s01.ts`, `docs/uat/m002-s01-review-lifecycle.md`, `package.json`
  - Do: Add a verify command for repeated publication lifecycle reconciliation and document the manual sandbox proof path.
  - Verify: `npm run verify:m002-s01`
  - Done when: Future agents can prove lifecycle stability through one command and one truthful UAT doc.

## Files Likely Touched

- `src/github/publisher.ts`
- `src/storage/sqlite.ts`
- `src/http/server.ts`
- `tests/github/review-lifecycle.test.ts`
- `tests/integration/m002-s01-review-lifecycle.test.ts`
- `scripts/verify-m002-s01.ts`
- `docs/uat/m002-s01-review-lifecycle.md`
- `package.json`
