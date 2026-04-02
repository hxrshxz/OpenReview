# S03: Repeated-flow diagnostics and trust proof

**Goal:** Prove that the same PR can move through repeated success, partial, and failure review runs while OpenReview keeps lifecycle state, diagnostics, and GitHub-visible output trustworthy and inspectable.
**Demo:** Repeatedly review the same PR through success, degraded, and failed runs; OpenReview keeps stable publication behavior and exposes enough diagnostics in local inspection state and GitHub-visible output to explain what happened each time.

## Must-Haves

- Repeated success/partial/failure review runs remain distinguishable and inspectable through persisted state and logs. (R009)
- GitHub-visible output stays stable and explanatory enough to distinguish repeated lifecycle outcomes. (R009)
- The slice includes one composed verify command and one manual proof path for repeated-flow trust behavior. (R009)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/integration/m002-s03-repeated-trust.test.ts`
- `npm run verify:m002` — replays repeated success/partial/failure flows through the composed runtime and asserts persisted/public diagnostics surfaces.
- `docs/uat/m002-s03-repeated-trust-proof.md` manual sandbox proof — exercise repeated outcomes on one PR and confirm the diagnostics remain trustworthy.

## Observability / Diagnostics

- Runtime signals: repeated-flow lifecycle logs with trigger source, path scope, publication reconciliation action, and stable error codes.
- Inspection surfaces: `npm run inspect:runs`, `npm run verify:m002`, persisted run/publication state, and GitHub-visible summary/check output.
- Failure visibility: repeated partial/failure outcomes preserve enough persisted/public diagnostics to compare why runs differed.
- Redaction constraints: never log secrets or raw provider credentials while expanding diagnostics.

## Integration Closure

- Upstream surfaces consumed: all M001 behavior plus M002/S01 lifecycle reconciliation and M002/S02 focused controls.
- New wiring introduced in this slice: final repeated-flow trust verify surface and any small diagnostics enhancements needed to make repeated outcomes comparable.
- What remains before the milestone is truly usable end-to-end: nothing inside M002 once this slice is complete.

## Tasks

- [x] **T01: Add repeated-flow trust contracts and scaffolding** `est:45m`
  - Why: The final trust claim needs one explicit composed contract before diagnostics behavior is tuned.
  - Files: `tests/integration/m002-s03-repeated-trust.test.ts`
  - Do: Add the failing repeated-flow integration contract for success/partial/failure on one PR lifecycle and the smallest scaffolding needed so it fails cleanly on missing trust-proof behavior.
  - Verify: `npm test -- tests/integration/m002-s03-repeated-trust.test.ts` (expected red assertions only)
  - Done when: The contract executes cleanly and failures localize missing repeated-flow trust behavior.
- [x] **T02: Harden repeated-flow diagnostics and GitHub-visible explanations** `est:1h`
  - Why: The slice exists to make repeated lifecycle outcomes understandable without reading code.
  - Files: `src/storage/sqlite.ts`, `src/github/publisher.ts`, `src/http/server.ts`
  - Do: Add any small persisted/log/rendering enhancements needed so repeated success/partial/failure runs remain comparable and explicit.
  - Verify: `npm test -- tests/integration/m002-s03-repeated-trust.test.ts`
  - Done when: The repeated-flow trust contract passes and the diagnostics surfaces explain why runs differ.
- [x] **T03: Add the final M002 verify flow and sandbox proof** `est:45m`
  - Why: M002 closes only when repeated-flow trust can be proven through one command and one truthful UAT path.
  - Files: `scripts/verify-m002.ts`, `docs/uat/m002-s03-repeated-trust-proof.md`, `package.json`
  - Do: Add the final milestone verify/UAT surfaces for repeated-flow trust.
  - Verify: `npm run verify:m002`
  - Done when: Future agents can prove M002 through one command and one UAT doc.

## Files Likely Touched

- `src/storage/sqlite.ts`
- `src/github/publisher.ts`
- `src/http/server.ts`
- `tests/integration/m002-s03-repeated-trust.test.ts`
- `scripts/verify-m002.ts`
- `docs/uat/m002-s03-repeated-trust-proof.md`
- `package.json`
