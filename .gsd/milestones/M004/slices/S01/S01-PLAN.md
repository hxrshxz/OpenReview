# S01: Review-context memory foundation

**Goal:** Introduce one bounded repo-memory/index artifact that captures reusable repo context, attaches it to both hosted and CLI review requests, and exposes an inspection surface.
**Demo:** Build a hosted or local review request and inspect a compact repo-memory artifact derived from fixed repo files; the same artifact is persisted on hosted runs, available through a local inspection command, and included in prompt construction.

## Must-Haves

- A shared repo-memory artifact is attached to both GitHub and CLI `ReviewRequest` shapes. (R020)
- The repo-memory artifact is bounded, deterministic, and inspectable. (R020)
- Prompt construction consumes the new memory artifact without bypassing repo policy or other core review contracts. (R020)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: no

## Verification

- `npm test -- tests/review/review-memory.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s01-review-memory.test.ts`
- `npm run verify:m004-s01` — exercises hosted + CLI review flows with repo-memory context and checks the inspection surfaces.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: hosted runs persist request snapshots that now include repo-memory context.
- Inspection surfaces: `npm run inspect:runs` for hosted state and `npm run inspect:memory -- --cwd <repo>` for local repo-memory inspection.
- Failure visibility: missing candidate files should degrade to an empty/partial memory artifact, not hard failure.
- Redaction constraints: only repo file content intentionally selected for memory may appear; no credentials or secrets should be synthesized or echoed outside the bounded artifact.

## Integration Closure

- Upstream surfaces consumed: shared review request builders, prompt builder, review schema/contracts, and existing run-state persistence.
- New wiring introduced in this slice: shared repo-memory builder, request-contract attachment, prompt inclusion, and local memory inspection command.
- What remains before the milestone is truly usable end-to-end: usefulness proof in S02 and the new expansion surface in S03.

## Tasks

- [x] **T01: Add failing contracts for bounded repo-memory attachment** `est:45m`
  - Why: The slice needs explicit proof for the memory artifact before wiring it into the core review path.
  - Files: `tests/review/review-memory.test.ts`, `tests/cli/local-review-request.test.ts`, `tests/integration/m004-s01-review-memory.test.ts`, `tests/support/git-fixture.ts`
  - Do: Add failing tests for the bounded memory artifact shape, local and hosted request attachment, prompt inclusion, and local inspection behavior.
  - Verify: `npm test -- tests/review/review-memory.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s01-review-memory.test.ts`
  - Done when: The failures point specifically at missing memory-contract and integration wiring.
- [x] **T02: Implement shared repo-memory building and request/prompt attachment** `est:1h30m`
  - Why: The slice exists to establish one reusable context-memory seam that later slices can build on.
  - Files: `src/review/contracts.ts`, `src/review/schema.ts`, `src/review/review-memory.ts`, `src/github/review-request.ts`, `src/cli/local-review-request.ts`, `src/review/prompt.ts`
  - Do: Add the review-memory contract and builder, load it from fixed candidate repo files for GitHub and CLI flows, attach it to review requests, and include it in prompt construction while keeping the artifact bounded and deterministic.
  - Verify: `npm test -- tests/review/review-memory.test.ts tests/cli/local-review-request.test.ts tests/integration/m004-s01-review-memory.test.ts && npm run typecheck`
  - Done when: Hosted and CLI requests both carry the same bounded memory artifact and prompt construction includes it.
- [x] **T03: Add the memory inspection and verify surfaces** `est:45m`
  - Why: Future agents need one direct way to inspect repo-memory artifacts without reading raw request blobs.
  - Files: `scripts/inspect-memory.ts`, `scripts/verify-m004-s01.ts`, `package.json`, `docs/uat/m004-s01-review-memory.md`
  - Do: Add a local inspection command, a slice-level verify script, and a concise UAT doc proving repo-memory generation and hosted persistence/CLI reuse.
  - Verify: `npm run verify:m004-s01`
  - Done when: The slice can be proven through one command and one truthful manual path.

## Files Likely Touched

- `src/review/contracts.ts`
- `src/review/schema.ts`
- `src/review/review-memory.ts`
- `src/github/review-request.ts`
- `src/cli/local-review-request.ts`
- `src/review/prompt.ts`
- `scripts/inspect-memory.ts`
- `scripts/verify-m004-s01.ts`
- `tests/review/review-memory.test.ts`
- `tests/cli/local-review-request.test.ts`
- `tests/integration/m004-s01-review-memory.test.ts`
- `tests/support/git-fixture.ts`
- `docs/uat/m004-s01-review-memory.md`
- `package.json`
