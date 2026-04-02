# S03: Local CLI review parity

**Goal:** Prove that developers can run OpenReview locally against staged, working-tree, and branch diffs using the same review engine, repo-policy shaping, provider path, and result semantics already exercised by the GitHub flow.
**Demo:** In a local git repository with `.openreview.yml`, run the OpenReview CLI in staged, working-tree, and branch-diff modes and see repo-aware findings/diagnostics rendered locally from the same shared review engine used by GitHub.

## Must-Haves

- A local diff collector can build canonical `ReviewRequest` payloads for staged, working-tree, and branch diff modes. (R003)
- The CLI uses the existing shared review engine/provider path and applies the same repo-policy shaping semantics as the GitHub flow. (R003)
- Local output clearly renders status, findings, and diagnostics without drifting from the shared review result contract. (R003)

## Proof Level

- This slice proves: integration
- Real runtime required: yes
- Human/UAT required: yes

## Verification

- `npm test -- tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`
- `npm run verify:s03` — replays local staged/worktree/branch fixture repositories or mocked git command outputs through the real CLI entrypoint and asserts request parity plus rendered output/exit-code behavior.
- `docs/uat/s03-local-cli-review-parity.md` manual proof — run the CLI in a real local repo and confirm staged, working-tree, and branch review modes all work with repo policy and visible diagnostics.

## Observability / Diagnostics

- Runtime signals: structured CLI execution logs include review mode (`staged|worktree|branch`), repo-policy summary, diff/file counts, and stable redacted error codes for git/config/provider failures.
- Inspection surfaces: CLI stdout/stderr, `npm run verify:s03`, and any persisted/local fixture outputs used by tests.
- Failure visibility: git command failures, invalid repo config, unsupported diff mode, and degraded provider results surface explicit exit codes and diagnostics rather than silent partial output.
- Redaction constraints: never echo provider secrets, raw tokens, or sensitive local file contents outside the intentionally reviewed diff context.

## Integration Closure

- Upstream surfaces consumed: shared review engine/provider/config contracts from S01/S02.
- New wiring introduced in this slice: local git diff collector, local repo-config loader, CLI entrypoint, and shared local output renderer.
- What remains before the milestone is truly usable end-to-end: self-host/final integration proof in S04.

## Tasks

- [x] **T01: Add S03 CLI contract tests and scaffolding** `est:45m`
  - Why: The CLI path introduces a new entrypoint and local git adapter; explicit failing tests are needed before implementation expands.
  - Files: `tests/cli/local-review-request.test.ts`, `tests/cli/output-renderer.test.ts`, `tests/integration/s03-cli-review.test.ts`
  - Do: Add named tests for local request building, shared output rendering, and composed CLI behavior; add minimal scaffold files so failures are about missing CLI behavior rather than missing imports.
  - Verify: `npm test -- tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts` (expected red assertions only)
  - Done when: The S03 test files execute cleanly and fail specifically on unimplemented CLI parity behavior.
- [x] **T02: Implement local diff collection and canonical request shaping** `est:1h`
  - Why: S03 only proves parity if staged/worktree/branch modes become the same canonical request shape the GitHub path already uses.
  - Files: `src/cli/git-diff.ts`, `src/cli/local-review-request.ts`, `src/config/local-repo-config.ts`, `src/review/contracts.ts`
  - Do: Add local git diff/file collection, load local `.openreview.yml`, and shape staged/worktree/branch inputs into canonical `ReviewRequest` values with repo policy applied.
  - Verify: `npm test -- tests/cli/local-review-request.test.ts tests/integration/s03-cli-review.test.ts`
  - Done when: Local diff modes produce validated canonical requests with policy-aware filtering/limits.
- [x] **T03: Add the CLI entrypoint and shared local result renderer** `est:1h`
  - Why: Parity requires a real user-facing CLI, not just internal request builders.
  - Files: `src/cli/command.ts`, `src/cli/output-renderer.ts`, `src/cli/main.ts`, `package.json`
  - Do: Add a minimal CLI command surface, reuse the shared review engine/provider path, render status/findings/diagnostics locally, and define stable exit-code behavior for success/partial/failure.
  - Verify: `npm test -- tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts`
  - Done when: The CLI can execute the shared review engine locally and render stable, inspectable output.
- [x] **T04: Verify CLI parity and document local usage** `est:1h`
  - Why: S03 closes only when the real CLI path is exercised truthfully and documented for a future agent or user.
  - Files: `scripts/verify-s03.ts`, `docs/uat/s03-local-cli-review-parity.md`, `package.json`
  - Do: Add a real S03 verify script that exercises the CLI entrypoint across supported modes and document the manual local proof path.
  - Verify: `npm test -- tests/integration/s03-cli-review.test.ts && npm run verify:s03`
  - Done when: The CLI parity proof is automated locally and the manual UAT path is documented honestly.

## Files Likely Touched

- `src/cli/git-diff.ts`
- `src/cli/local-review-request.ts`
- `src/cli/output-renderer.ts`
- `src/cli/command.ts`
- `src/cli/main.ts`
- `src/config/local-repo-config.ts`
- `scripts/verify-s03.ts`
- `tests/cli/local-review-request.test.ts`
- `tests/cli/output-renderer.test.ts`
- `tests/integration/s03-cli-review.test.ts`
- `docs/uat/s03-local-cli-review-parity.md`
- `package.json`
