---
estimated_steps: 5
estimated_files: 5
---

# T01: Add S02 contract tests and repo-policy scaffolding

**Slice:** S02 — Inline findings, commands, and repo controls
**Milestone:** M001

## Description

Codify S02 before implementation sprawls. This task adds the failing contract tests for repo config parsing, inline publication, PR commands, and the composed S02 loop, plus the smallest scaffolding files needed so the suite fails on missing slice behavior rather than missing imports or setup errors.

## Steps

1. Add `tests/config/repo-config.test.ts` covering valid config parsing, invalid config failure shape, and effective policy normalization.
2. Add `tests/github/inline-publisher.test.ts` covering inline comment publication, unmappable finding degradation, and preservation of the stable summary/check lifecycle.
3. Add `tests/github/command-handler.test.ts` covering basic PR command parsing, supported/unsupported command handling, and rerun intent extraction.
4. Add `tests/integration/s02-inline-review-flow.test.ts` for the composed runtime expectation: repo config affects the request, inline comments publish, and a command rerun reuses stable summary/check surfaces.
5. Create the minimum placeholder/scaffold modules so these tests run cleanly under Vitest and fail specifically on unimplemented S02 behavior.

## Must-Haves

- [ ] The named S02 tests execute under Vitest without bootstrap/import failures.
- [ ] The remaining failures cleanly describe the missing S02 behaviors: repo policy shaping, inline publication, and command-triggered reruns.

## Verification

- `npm test -- tests/config/repo-config.test.ts tests/github/inline-publisher.test.ts tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts` (expected red assertions only)
- Confirm the failures mention the missing slice behavior rather than missing files, broken setup, or type/runtime bootstrap issues.

## Observability Impact

- Signals added/changed: named failing slice contracts for repo-config parsing, inline publication, and command-triggered reruns.
- How a future agent inspects this: run the targeted S02 Vitest files.
- Failure state exposed: the exact missing S02 boundary is visible in failing assertions instead of being inferred from ad hoc manual testing.

## Inputs

- `.gsd/milestones/M001/slices/S02/S02-PLAN.md` — defines the S02 verification targets and scope.
- S01 runtime/publisher/runner code under `src/` — the S02 contracts must extend these seams rather than invent a parallel architecture.

## Expected Output

- `tests/config/repo-config.test.ts`, `tests/github/inline-publisher.test.ts`, `tests/github/command-handler.test.ts`, `tests/integration/s02-inline-review-flow.test.ts` — executable S02 contracts.
- Minimal scaffold files under `src/` so the tests fail on unimplemented slice behavior instead of setup noise.