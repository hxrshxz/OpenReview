# M004: Product Expansion

**Vision:** Broaden OpenReview beyond the trusted core reviewer by adding deeper repo-aware context and selected new product surfaces in ways that clearly improve review usefulness without fragmenting the GitHub + CLI product identity.

## Success Criteria

- OpenReview can use deeper repo-aware context that measurably improves review usefulness in at least one real workflow without regressing the core hosted and CLI review loops.
- At least one new product surface beyond the existing GitHub App + CLI path is integrated cleanly with the shared review engine and operational model.
- Expansion work remains observable, supportable, and bounded so the product still feels like a reviewer rather than a generic dev platform.

## Key Risks / Unknowns

- Repo memory/indexing can sprawl into infrastructure-heavy scope if it is not tightly limited to review-relevant context.
- New surfaces such as dashboards or IDE flows can dilute the product if they are added before they have a clear role in the reviewer loop.
- Expansion features can easily bypass the trusted shared review contracts if they are implemented as one-off subsystems.

## Proof Strategy

- Repo-memory value risk → retire in S01 by proving one bounded review-context memory/index captures reusable repo knowledge and feeds it back into review requests for both hosted and CLI flows.
- Retrieval usefulness risk → retire in S02 by proving memory-backed context changes review behavior in a measurable, inspectable way on real fixture workflows.
- New-surface coherence risk → retire in S03 by proving one additional product surface integrates with the shared runtime and inspection model cleanly.
- Final expansion-assembly risk → retire in S04 by proving the deeper-context path and the new surface work together without regressing the trusted core reviewer loop.

## Verification Classes

- Contract verification: retrieval contracts, context-store schema tests, new-surface contract tests, and fixture-based quality assertions.
- Integration verification: hosted GitHub flow and local CLI flow consuming deeper repo-aware context through the shared review engine.
- Operational verification: context-store inspection, stale-index failure visibility, and supportable runtime behavior for any new surface.
- UAT / human verification: compare baseline vs memory-backed review usefulness and exercise the new surface end to end.

## Milestone Definition of Done

This milestone is complete only when all are true:

- all slice deliverables are complete
- deeper repo-aware context and the selected new surface are wired into the real shared review engine/runtime
- expansion features can be inspected and debugged through clear operational surfaces
- success criteria are re-checked against live or truthful fixture-backed behavior, not just architecture claims
- final integrated acceptance scenarios pass without regressing the established GitHub + CLI product loop

## Requirement Coverage

- Covers: R020, R022
- Partially covers: none
- Leaves for later: R023, R024, R025
- Orphan risks: none

## Slices

- [x] **S01: Review-context memory foundation** `risk:high` `depends:[]`
  > After this: OpenReview can build and inspect one bounded repo-memory/index artifact that feeds reusable project context into both hosted and CLI review requests.

- [x] **S02: Memory-backed review usefulness proof** `risk:medium` `depends:[S01]`
  > After this: memory-backed context measurably changes review behavior on real fixture workflows and remains inspectable when retrieval misses or goes stale.

- [x] **S03: Expansion surface on shared runtime** `risk:medium` `depends:[S01]`
  > After this: one new product surface beyond GitHub App + CLI consumes the same review/context/runtime contracts without creating a parallel product.

- [x] **S04: Final expansion assembly proof** `risk:medium` `depends:[S02,S03]`
  > After this: deeper repo-aware context and the new surface work together with the trusted core reviewer loop and can be proven through one integrated acceptance path.

## Boundary Map

### S01 → S02

Produces:
- bounded repo-memory/index schema and storage format
- inspection surface for stored/retrieved review context
- shared context attachment point on the review request/prompt path

Consumes:
- M001-M003 shared review engine, repo-config behavior, provider/runtime surfaces, and self-host observability patterns

### S01 → S03

Produces:
- stable context-store/query seam reusable by a future surface
- explicit context inspection surfaces so downstream UI/UX work does not need to read raw storage directly

Consumes:
- M001-M003 core runtime and inspection model

### S02 → S04

Produces:
- proof that deeper repo-aware context improves or changes review behavior in a real workflow
- retrieval diagnostics for misses, stale data, or bounded context selection

Consumes from S01:
- repo-memory/index schema and shared context attachment seam

### S03 → S04

Produces:
- one integrated new surface on top of the shared review/context/runtime model
- user-visible entrypoint and diagnostics for the new surface

Consumes from S01:
- inspectable context-store/query seam

Consumes from M001-M003:
- stable review engine, provider/runtime selection, publication behavior, and self-host surfaces
