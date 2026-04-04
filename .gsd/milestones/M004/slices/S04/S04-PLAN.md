# S04: Final expansion assembly proof

**Goal:** Prove one integrated OpenReview path where a memory-backed hosted review is visible through the new admin surface, the same fixture repo still works through the CLI, and the trusted core reviewer loop remains inspectable and unregressed.
**Demo:** Start the OpenReview runtime with deterministic fixtures, deliver a signed pull-request webhook that produces a memory-backed hosted run, confirm `/admin` and `/admin/api/overview` show the same bounded retrieval diagnostics found in `inspect:runs`, then run the local CLI against the matching fixture repo and verify the same review contract and memory-hit diagnostics still hold.

## Must-Haves

- The final proof exercises the real hosted webhook path, persisted run state, and admin/dashboard surface together rather than proving memory and admin behavior in isolation. (R020, R022)
- The final proof re-checks the local CLI loop against the same fixture shape so M004 expansion work does not silently regress the trusted core reviewer path. (R003, R020, R022)
- Admin, hosted inspection, and CLI diagnostics stay bounded, redacted, and derived from shared review/runtime contracts instead of slice-local formatting or hidden test doubles. (R009, R020, R022)

## Proof Level

- This slice proves: final-assembly
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/integration/s01-review-loop.test.ts tests/integration/s03-cli-review.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m004-s03-admin-dashboard.test.ts tests/integration/m004-s04-expansion-assembly.test.ts`
- `npm run verify:m004-s04` — boots the real runtime with deterministic fixtures, drives the hosted webhook flow, asserts `/admin` + `/admin/api/overview` against persisted run state, checks `inspect:runs` / `inspect:memory`, and reruns the CLI proof on the matching fixture repo.
- `npm run verify:m004` — replays the M004 proof chain, ending with the final assembled expansion proof.
- `npm run typecheck`

## Observability / Diagnostics

- Runtime signals: existing `review_run.started`, `review_run.completed`, and `review_run.failed` events remain the canonical lifecycle signals for the hosted flow, with memory retrieval state persisted on `reviewRequest.memoryContext`.
- Inspection surfaces: `/admin`, `/admin/api/overview`, `/readyz`, `/configz`, `npm run inspect:runs`, `npm run inspect:memory -- --cwd <repo> --target staged`, and `npm run verify:m004-s04`.
- Failure visibility: the final proof must fail by stage (`webhook`, `memory retrieval`, `admin snapshot`, `inspect surface`, or `cli parity`) while preserving stable `errorCode` / `selectionStatus` diagnostics instead of vague assertion noise.
- Redaction constraints: do not expose provider keys, GitHub private keys, webhook secrets, raw prompts, or unbounded repo-memory content in admin HTML, JSON inspection, verify output, or CLI diagnostics.

## Integration Closure

- Upstream surfaces consumed: `src/http/server.ts`, `src/http/admin-dashboard.ts`, `src/http/runtime-inspection.ts`, `src/github/review-request.ts`, `src/cli/main.ts`, `src/cli/local-review-request.ts`, `src/cli/output-renderer.ts`, `src/review/review-memory-retrieval.ts`, `scripts/inspect-memory.ts`, and `scripts/inspect-runs.ts`.
- New wiring introduced in this slice: one final-assembly fixture/proof harness plus any small inspection-surface alignment needed so hosted/admin/CLI proofs all describe the same bounded memory-backed review state.
- What remains before the milestone is truly usable end-to-end: nothing inside M004 once this slice passes; later expansion work belongs to a new milestone.

## Main Implementation Risks

- The proof can become dishonest if it bypasses the canonical webhook or CLI entrypoints and instead asserts on request-builder internals or test-only state.
- `/admin`, `/admin/api/overview`, `inspect:runs`, and CLI memory diagnostics can drift if each surface formats retrieval state independently.
- Reused SQLite state or unstable run ordering can make the dashboard proof flaky and mask real regressions.
- Showing deeper memory diagnostics on the admin surface increases redaction risk unless bounded excerpts and selected paths remain the only exposed repo-memory details.
- Regression coverage can stay too narrow unless the final proof deliberately reruns core hosted and CLI verification paths alongside the new assembly path.

## Tasks

- [x] **T01: Add failing final-assembly contracts for hosted memory + admin + CLI parity** `est:1h`
  - Why: S04 needs one explicit integrated proof target before any last-mile inspection or verify wiring lands, otherwise the slice will only restate what S02 and S03 already proved separately.
  - Files: `tests/integration/m004-s04-expansion-assembly.test.ts`, `tests/support/env.ts`, `tests/support/git-fixture.ts`
  - Do: Add a failing integration test that starts the real server runtime, delivers a signed pull-request webhook against deterministic fixtures, asserts the persisted run records a memory hit with bounded selected paths, checks `/admin` and `/admin/api/overview` expose the same redacted review + memory state, then runs the CLI against the matching fixture repo and asserts the core review result plus memory diagnostics still hold.
  - Verify: `npm test -- tests/integration/m004-s04-expansion-assembly.test.ts`
  - Done when: The failure points isolate missing final-assembly wiring or inspection drift instead of unrelated base-loop behavior.
- [x] **T02: Align canonical inspection surfaces and close final proof gaps** `est:1h30m`
  - Why: The slice only matters if the admin surface, persisted hosted state, and CLI diagnostics all report the same bounded memory-backed truth rather than separate slice-local interpretations.
  - Files: `src/http/runtime-inspection.ts`, `src/http/admin-dashboard.ts`, `scripts/inspect-runs.ts`, `scripts/inspect-memory.ts`, `src/cli/output-renderer.ts`, `src/http/server.ts`
  - Do: Reuse one shared run-summary shape wherever practical for admin and script inspection, add any missing bounded fields needed to identify the latest memory-backed hosted run and compare it with CLI memory diagnostics, and tighten phase/error labeling so the final proof can fail explicitly at webhook, retrieval, admin, or CLI parity boundaries without adding a parallel runtime or frontend path.
  - Verify: `npm test -- tests/integration/s01-review-loop.test.ts tests/integration/s03-cli-review.test.ts tests/integration/m004-s02-memory-usefulness.test.ts tests/integration/m004-s03-admin-dashboard.test.ts tests/integration/m004-s04-expansion-assembly.test.ts && npm run typecheck`
  - Done when: Admin overview, `inspect:runs`, and CLI/operator diagnostics expose consistent bounded memory and review state while the core hosted and CLI loop tests still pass.
- [x] **T03: Add final proof commands and truthful manual acceptance path** `est:1h`
  - Why: M004 is not complete until a future agent can rerun one exact proof command and one manual/browser path without reconstructing hidden setup assumptions.
  - Files: `scripts/verify-m004-s04.ts`, `docs/uat/m004-s04-expansion-assembly.md`, `package.json`
  - Do: Add a slice verify script that orchestrates the hosted webhook → admin inspection → `inspect:runs` / `inspect:memory` → CLI proof chain with deterministic fixtures and stage-labeled assertions, add a milestone-level verify entrypoint strategy that chains the M004 slice proofs in order, and write a concise UAT doc covering the browser check of `/admin` plus the hosted/CLI parity expectations.
  - Verify: `npm run verify:m004-s04 && npm run verify:m004`
  - Done when: One command proves the assembled slice, one milestone command replays M004 end to end, and one doc describes a truthful manual rerun path.

## Files Likely Touched

- `tests/integration/m004-s04-expansion-assembly.test.ts`
- `tests/support/env.ts`
- `tests/support/git-fixture.ts`
- `src/http/runtime-inspection.ts`
- `src/http/admin-dashboard.ts`
- `src/http/server.ts`
- `src/cli/output-renderer.ts`
- `scripts/inspect-runs.ts`
- `scripts/inspect-memory.ts`
- `scripts/verify-m004-s04.ts`
- `scripts/verify-m004.ts`
- `docs/uat/m004-s04-expansion-assembly.md`
- `package.json`
