# M004: Product Expansion — Context

**Gathered:** 2026-04-02
**Status:** Ready for planning

## Project Description

This milestone expands OpenReview beyond its core GitHub + CLI reviewer into a broader product surface. It is where deeper repository understanding, additional interfaces, and broader ecosystem reach can be added once the core loops are already proven, trusted, and deployable.

## Why This Milestone

The user’s long-term vision includes a richer reviewer that understands repositories more deeply and can eventually support more surfaces and capabilities. Those are valuable differentiators, but they should build on a working, trusted review product rather than delay it.

## User-Visible Outcome

### When this milestone is complete, the user can:

- use a richer OpenReview product with deeper repo understanding and broader surfaces than the initial GitHub App + CLI loop
- access selected expansion capabilities such as deeper repo memory/indexing, additional integrations, or richer management surfaces depending on final scope

### Entry point / environment

- Entry point: GitHub App, CLI, and any newly introduced product surfaces such as dashboard or IDE integration
- Environment: production-like hosted/self-hosted service environment plus whichever new surfaces are approved
- Live dependencies involved: existing GitHub/provider/runtime integrations plus any approved new integration surfaces

## Completion Class

- Contract complete means: new surfaces and deeper repo-understanding capabilities have clear contracts, ownership, and verification
- Integration complete means: expansion capabilities work without breaking the trusted core reviewer loop
- Operational complete means: new surfaces remain observable, supportable, and appropriately bounded in scope

## Final Integrated Acceptance

To call this milestone complete, we must prove:

- deeper repo-understanding capabilities measurably improve the review experience in a real workflow rather than existing only as an architectural idea
- any newly added surface integrates with the existing review engine and operational model cleanly
- expansion work does not regress the core GitHub + CLI user loop already established in earlier milestones

## Risks and Unknowns

- Deeper memory/indexing can create large infrastructure and product complexity if not tightly scoped
- Additional surfaces like dashboards or IDE integrations can fragment the product if added before a coherent role is defined
- Multi-host or advanced automation expansion can pull the roadmap away from the reviewer’s core value

## Existing Codebase / Prior Art

- `M001` through `M003` outputs — stable core review engine, trusted workflows, provider breadth, and deployment posture are prerequisites for sensible expansion
- `https://docs.coderabbit.ai` — reference for adjacent category features such as knowledge base, CLI/IDE surfaces, and broader workflow tools

> See `.gsd/DECISIONS.md` for all architectural and pattern decisions — it is an append-only register; read it during planning, append to it during execution.

## Relevant Requirements

- R020 — deeper repo memory/indexing
- R022 — dashboard/admin surface
- R023 — multi-host expansion
- R024 — advanced autofix/code-mod workflows
- R025 — IDE review surfaces

## Scope

### In Scope

- deeper repo-understanding capabilities once justified by earlier milestone learnings
- selected expansion surfaces such as dashboard or IDE integration if re-confirmed when this milestone is planned
- product capabilities that broaden OpenReview without changing its core identity as a reviewer

### Out of Scope / Non-Goals

- rebuilding the core reviewer from scratch
- de-scoping earlier milestone operational requirements
- random feature accumulation without requirement ownership and real proof expectations

## Technical Constraints

- Expansion features must plug into established review contracts and observability patterns
- New surfaces should be added only when their role in the primary user loop is clear
- Deeper memory/indexing should not be assumed necessary everywhere; it must be justified by measurable review benefits

## Integration Points

- repo indexing or memory infrastructure — if approved
- dashboard/IDE/runtime surfaces — if approved
- existing GitHub/provider/review engine — must remain the system of record
- any new external hosts or tools — only if the roadmap explicitly expands there

## Open Questions

- Which expansion surface matters most after the core product works? — dashboard, IDE, memory/indexing, and multi-host work should be re-prioritized from actual adoption signals
- What proof would justify deeper repo memory/indexing? — needs concrete quality wins, not just architectural appeal
- How much expansion keeps OpenReview focused instead of turning it into a general AI dev platform? — still open by design
