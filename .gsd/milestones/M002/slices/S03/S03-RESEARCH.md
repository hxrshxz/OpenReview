# S03 Research — Repeated-flow diagnostics and trust proof

**Milestone:** M002  
**Slice:** S03 — Repeated-flow diagnostics and trust proof  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Close M002 by proving that repeated PR review flows remain understandable and trustworthy across success, partial, and failure paths — not just repeated success cases.

## Executive recommendation

Keep this slice focused on **composed diagnostics proof**, not another round of foundational refactoring.

What already exists:

- structured run logs with trigger source/path scope
- persisted run/publication state
- verify surfaces for earlier slices
- explicit degraded/failure review results

What is still missing for trust proof:

- repeated-flow proof that exercises success, partial, and failure behavior on the same PR lifecycle
- explicit diagnostics/state that make those repeated outcomes comparable without reading code
- one final M002 verify/UAT surface

## Key findings

- Most missing work belongs in verify/integration surfaces plus a few small state/log enhancements.
- The highest-leverage seam is `src/http/server.ts` + `src/storage/sqlite.ts` + `src/github/publisher.ts`.
- This slice should prove the system is explainable under repetition, not build a new subsystem.

## Existing code and patterns

- `src/storage/sqlite.ts` — current durable run/publication state.
- `src/http/server.ts` — current structured log surface.
- `src/github/publisher.ts` — current summary/check/inline reconciliation and degraded rendering behavior.
- `scripts/verify-m002-s01.ts` and `scripts/verify-m002-s02.ts` — verify-script pattern to extend.

## Constraints

- Preserve working behavior from M001 and M002/S01–S02.
- Prefer small explicit diagnostics additions over broad schema churn.
- Keep the final trust proof centered on repeated real-world PR behavior.

## Common pitfalls

- Adding more low-level contracts instead of one composed repeated-flow proof.
- Logging extra noise without making failure state easier to compare across runs.
- Treating partial/failure output as one-off instead of a repeated lifecycle state to inspect.

## Open risks

- The same PR moving across success → partial → failure may expose thin spots in persisted publication diagnostics.
- GitHub-visible surfaces may still be less explanatory than local inspection state unless the summary/check text is tightened.

## Sources

- Current M002 runtime/log/store/publisher implementation and parallel M002/S03 research pass executed on 2026-04-02.
