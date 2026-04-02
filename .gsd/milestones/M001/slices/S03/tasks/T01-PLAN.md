---
estimated_steps: 5
estimated_files: 5
---

# T01: Add S03 CLI contract tests and scaffolding

**Slice:** S03 — Local CLI review parity
**Milestone:** M001

## Description

Bootstrap S03 with explicit failing CLI parity contracts. This task adds the named test files for local request building, local output rendering, and composed CLI behavior, plus the minimum scaffolding modules needed so the suite fails on missing slice behavior instead of missing imports or setup noise.

## Steps

1. Add `tests/cli/local-review-request.test.ts` for staged/worktree/branch request-shaping behavior.
2. Add `tests/cli/output-renderer.test.ts` for local status/findings/diagnostics rendering.
3. Add `tests/integration/s03-cli-review.test.ts` for the composed CLI entrypoint expectation.
4. Add minimal scaffold modules under `src/cli/` so the tests run cleanly.
5. Confirm the red suite is about missing CLI parity behavior only.

## Must-Haves

- [ ] The named S03 test files execute under Vitest without import/bootstrap failures.
- [ ] Remaining failures describe missing local request-shaping, rendering, and CLI-entrypoint behavior.

## Verification

- `npm test -- tests/cli/local-review-request.test.ts tests/cli/output-renderer.test.ts tests/integration/s03-cli-review.test.ts` (expected red assertions only)
- Confirm failures reference missing S03 behavior instead of setup/runtime noise.

## Observability Impact

- Signals added/changed: named failing CLI parity contracts.
- How a future agent inspects this: run the targeted S03 Vitest files.
- Failure state exposed: missing local diff collection / rendering / CLI behavior becomes explicit in tests.

## Inputs

- `.gsd/milestones/M001/slices/S03/S03-PLAN.md` — S03 scope and verification targets.
- Existing shared review engine/provider/config code from S01/S02.

## Expected Output

- `tests/cli/local-review-request.test.ts`, `tests/cli/output-renderer.test.ts`, `tests/integration/s03-cli-review.test.ts` — executable S03 contracts.
- Minimal scaffold modules under `src/cli/` so the suite fails cleanly on missing slice behavior.