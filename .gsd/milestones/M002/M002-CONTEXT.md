# M002: Review Intelligence & Workflow — Context

**Gathered:** 2026-04-02
**Status:** Ready for planning

## Project Description

This milestone improves trust and day-to-day usability after the first deployable OpenReview loop exists. It focuses on making review output feel more intelligent and better behaved rather than merely present: better repo-aware controls, improved comment lifecycle, stronger diagnostics, and a smoother interactive workflow inside pull requests.

## Why This Milestone

A review bot that technically works but produces noisy, repetitive, or poorly scoped feedback will not be adopted. M002 exists to harden the product’s judgment, interaction model, and lifecycle behavior so OpenReview feels useful in repeated real-world usage rather than just impressive in a first demo.

## User-Visible Outcome

### When this milestone is complete, the user can:

- get more trustworthy reviews that better respect repo-specific instructions, path rules, and update patterns on changing pull requests
- interact with OpenReview inside GitHub without excessive duplicate comments or confusing review lifecycle behavior

### Entry point / environment

- Entry point: GitHub App, hosted review service, and CLI integration surfaces built on M001
- Environment: GitHub + production-like hosted or self-hosted service environment
- Live dependencies involved: GitHub App/webhooks, PR APIs, review state persistence, provider APIs

## Completion Class

- Contract complete means: review state, comment lifecycle rules, repo-aware controls, and command workflows are implemented with stable interfaces and verification
- Integration complete means: a real PR can be reviewed repeatedly over updates without spam, manual commands affect the review scope correctly, and diagnostics remain visible
- Operational complete means: review reruns, partial updates, and state transitions are observable and recoverable under normal service lifecycle conditions

## Final Integrated Acceptance

To call this milestone complete, we must prove:

- the same pull request can be reviewed across multiple updates without uncontrolled duplicate comment spam
- a maintainer can issue PR commands that rerun or focus review behavior and see the resulting review lifecycle update correctly
- repo instructions and path rules materially change the resulting review output in a real GitHub flow

## Risks and Unknowns

- Duplicate suppression and comment lifecycle logic can become brittle if review state is not modeled cleanly
- Richer commands and scope controls can create complexity that leaks into unclear UX
- Better review quality may require more context shaping or persistence than first assumed

## Existing Codebase / Prior Art

- `M001` outputs — the first live GitHub App, backend, CLI, provider, and config contracts become the base for all work in this milestone
- `https://docs.coderabbit.ai` — reference for the category’s command, configuration, and repo-aware review expectations
- `https://docs.github.com/en/apps/overview` — baseline GitHub App integration model remains the repo-connected foundation

> See `.gsd/DECISIONS.md` for all architectural and pattern decisions — it is an append-only register; read it during planning, append to it during execution.

## Relevant Requirements

- R006 — improve the usefulness and trust of review output
- R007 — deepen automatic/manual/command-based workflows
- R008 — mature repo instructions and review controls
- R009 — keep failure and partial-failure behavior visible as review workflows become richer

## Scope

### In Scope

- comment lifecycle and duplicate suppression
- richer repo-aware controls and instruction handling
- better PR command workflows and focused reruns
- stronger review diagnostics and observability
- quality improvements that make repeated usage trustworthy

### Out of Scope / Non-Goals

- broad native provider expansion
- large deployment/self-hosting improvements
- deep repository indexing/memory
- dashboard/admin products
- multi-host expansion

## Technical Constraints

- Improvements should build on M001 review contracts rather than replace them with an unrelated pipeline
- Comment lifecycle rules must stay explainable and inspectable for future agents and maintainers
- Additional intelligence should not destroy the bug/risk-first contract established in M001

## Integration Points

- GitHub review/comment APIs — updating, suppressing, and managing review outputs over time
- review state persistence — storing enough state to prevent spam and support reruns
- repo config/instructions — shaping review behavior repeatedly and predictably
- provider/model execution — preserving output quality while changing orchestration

## Open Questions

- How much persistent review memory is needed before M004 indexing work? — likely enough for lifecycle/dedup, not full semantic memory
- Should review outputs support severity/confidence metadata explicitly? — likely useful, but the exact contract remains open
- What is the cleanest user-facing command set? — needs validation against the smallest useful PR interaction model
