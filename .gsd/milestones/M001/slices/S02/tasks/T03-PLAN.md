---
estimated_steps: 5
estimated_files: 6
---

# T03: Publish inline findings with diff mapping and persisted diagnostics

**Slice:** S02 — Inline findings, commands, and repo controls
**Milestone:** M001

## Description

Turn canonical findings into real inline PR review comments. This task adds deterministic diff mapping, extends the publisher with inline comment publication, and persists enough publication/mapping diagnostics that reruns and unmapped findings remain inspectable.

## Steps

1. Extend the GitHub client boundary with the minimum write APIs needed for review comments.
2. Add a diff-mapping module that translates canonical findings into GitHub review comment coordinates.
3. Extend `src/github/publisher.ts` to create inline review comments while preserving stable summary/check behavior.
4. Persist inline publication or mapping diagnostics in SQLite-backed state where it materially helps future inspection.
5. Green the inline publication tests and composed integration expectations.

## Must-Haves

- [ ] Mappable findings publish as GitHub inline comments without breaking stable summary/check reuse.
- [ ] Unmappable findings degrade explicitly and remain visible through diagnostics.

## Verification

- `npm test -- tests/github/inline-publisher.test.ts tests/integration/s02-inline-review-flow.test.ts`
- Confirm the tests assert both mapped inline publication and degraded/unmappable behavior.

## Observability Impact

- Signals added/changed: inline publication counts, mapping failures, and persisted publication diagnostics.
- How a future agent inspects this: targeted inline publisher tests, SQLite publication state, and GitHub-visible inline comments.
- Failure state exposed: mapping failures become explicit diagnostics instead of silently dropping findings.

## Inputs

- Policy-aware request shaping from T02.
- S01 publisher/runtime/store seams.

## Expected Output

- `src/github/diff-mapper.ts`, updated GitHub client/publisher/store code, and green inline publication verification.