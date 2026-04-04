---
id: S04
parent: M004
milestone: M004
provides:
  - Final assembled proof that memory-backed hosted review, admin inspection, persisted state, and CLI parity all work together
  - A reusable final-assembly harness for checking hosted/admin/CLI state alignment
  - Milestone-level proof commands for M004
requires:
  - slice: S02
    provides: Deterministic memory retrieval and usefulness proof
  - slice: S03
    provides: Shared-runtime admin dashboard and overview snapshot
affects: []
key_files:
  - tests/integration/m004-s04-expansion-assembly.test.ts
  - scripts/verify-m004-s04.ts
  - scripts/inspect-runs.ts
  - docs/uat/m004-s04-expansion-assembly.md
  - package.json
key_decisions:
  - Final M004 proof reuses the real hosted webhook path and local CLI path rather than isolated builder tests.
  - Admin, script inspection, and CLI surfaces must agree on bounded memory-backed state.
patterns_established:
  - Final expansion proof = hosted event + persisted state + user-visible surface + CLI parity on the same fixture shape
observability_surfaces:
  - /admin
  - /admin/api/overview
  - npm run inspect:runs
  - npm run inspect:memory
  - npm run verify:m004-s04
  - npm run verify:m004
drill_down_paths: []
duration: 1h
verification_result: passed
completed_at: 2026-04-03T01:32:00Z
---

# S04: Final expansion assembly proof

**M004 now closes with one integrated path proving that memory-backed hosted review, the admin dashboard, persisted inspection, and CLI parity all work together without regressing the core product loop.**

## What Happened

S04 did not add another subsystem. Instead, it proved that the expansion work from S01-S03 composes cleanly: a real hosted webhook run produces a memory-backed review, the resulting state is visible through the new admin surface and through `inspect:runs`, and the local CLI still works on the matching fixture repo with memory diagnostics intact.

To support that proof, `inspect-runs` now exposes aligned run summaries alongside raw persisted state. That makes it easier to compare script inspection with `/admin/api/overview` and the dashboard HTML without losing access to the underlying detailed records.

The final result is a slice-level verification command and a milestone-level M004 proof chain that close the milestone honestly around the real runtime entrypoints and the new product surface.

## Verification

- `npm test -- tests/integration/m004-s04-expansion-assembly.test.ts`
- `npm run verify:m004-s04`
- `npm run verify:m004`
- `npm test`
- `npm run typecheck`

## Requirements Advanced

- R020 — Re-checked deeper repo-memory behavior as part of the final assembled product loop.
- R022 — Re-checked the new admin surface in the same final runtime path as the core reviewer flow.

## Requirements Validated

- none newly promoted here; this slice closes the integrated milestone proof for the expansion work introduced in S01-S03.

## New Requirements Surfaced

- none

## Requirements Invalidated or Re-scoped

- none

## Deviations

none

## Known Limitations

- The admin surface remains intentionally read-only and local/self-host oriented.
- M004 does not expand into multi-host, autofix, or IDE product surfaces; those remain deferred beyond the completed roadmap scope.

## Follow-ups

- none inside M004; subsequent expansion belongs to a new milestone if reprioritized.

## Files Created/Modified

- `tests/integration/m004-s04-expansion-assembly.test.ts` — added final expansion assembly coverage.
- `scripts/verify-m004-s04.ts` — added the integrated slice proof command.
- `scripts/inspect-runs.ts` — added aligned run summaries for cross-surface comparison.
- `docs/uat/m004-s04-expansion-assembly.md` — documented the manual final proof path.
- `package.json` — exposed `verify:m004-s04` and `verify:m004`.

## Forward Intelligence

### What the next slice should know
- The cleanest way to grow future expansion features is to keep proving them against the hosted runtime, persisted inspection, and local CLI together rather than in isolation.

### What's fragile
- If future work adds richer admin views or memory diagnostics without reusing the shared snapshot/summaries, surface drift will return quickly.

### Authoritative diagnostics
- `npm run verify:m004-s04` is the highest-signal final proof for the assembled expansion behavior because it crosses every relevant user/operator surface.

### What assumptions changed
- The expansion milestone did not need a heavier frontend or indexing platform to feel materially broader; bounded memory plus one shared-runtime admin surface were enough to prove meaningful product expansion.
