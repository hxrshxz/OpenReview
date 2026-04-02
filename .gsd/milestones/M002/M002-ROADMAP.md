# M002: Review Intelligence & Workflow

**Vision:** Make OpenReview trustworthy in repeated real-world PR usage by improving comment lifecycle behavior, repo-aware controls, focused reruns, and failure/diagnostic clarity without changing the core M001 review identity.

## Success Criteria

- The same pull request can be reviewed repeatedly across updates and reruns without uncontrolled duplicate summary or inline comment spam.
- Maintainers can use basic PR commands to trigger focused review behavior and see the resulting lifecycle update correctly.
- Repo instructions and path controls materially change the resulting review output in repeated GitHub review flows.
- Review lifecycle and rerun diagnostics remain inspectable locally and visible in GitHub.

## Key Risks / Unknowns

- Inline comment lifecycle can become brittle if publication state is not modeled cleanly across reruns and new head SHAs.
- Focused commands and richer controls can fork the review flow if they bypass the shared runtime path.
- Better repo-aware behavior can become confusing if effective policy is not inspectable and stable between automatic and manual reruns.

## Proof Strategy

- Review publication lifecycle / duplicate suppression risk → retire in S01 by proving reruns and new head SHAs reconcile summary/check/inline publication instead of spamming duplicates.
- Focused command / repo-aware control risk → retire in S02 by proving commands can rerun or focus review scope through the same flow while effective policy remains inspectable.
- Repeated-usage trust / diagnostics risk → retire in S03 by proving the composed lifecycle is stable and observable across multi-update PR flows with degraded/failure cases.

## Verification Classes

- Contract verification: Vitest suites for lifecycle reconciliation, command parsing, effective policy shaping, and rendered GitHub outputs.
- Integration verification: composed runtime fixture replay across repeated PR updates and command-triggered reruns.
- Operational verification: persisted publication/run state and local inspection commands remain sufficient to localize lifecycle failures.
- UAT / human verification: sandbox repo proof that repeated PR updates and commands behave without spam and with visible diagnostics.

## Milestone Definition of Done

This milestone is complete only when all are true:

- all slice deliverables are complete
- repeated PR review lifecycle behavior is actually wired through the real GitHub flow
- command-triggered focused reruns use the shared orchestration path
- success criteria are re-checked against repeated real behavior, not only one-shot fixtures
- final integrated acceptance scenarios for multi-update PRs pass

## Requirement Coverage

- Covers: R006, R007, R008, R009
- Partially covers: none
- Leaves for later: R021, R020, R022, R023, R024, R025
- Orphan risks: none

## Slices

- [ ] **S01: Review publication lifecycle and duplicate suppression** `risk:high` `depends:[]`
  > After this: repeated PR updates and reruns reconcile summary/check/inline outputs instead of duplicating them uncontrollably.
- [ ] **S02: Focused commands and effective repo controls** `risk:medium` `depends:[S01]`
  > After this: maintainers can issue focused commands and see repo-aware review scope change through the same runtime path.
- [ ] **S03: Repeated-flow diagnostics and trust proof** `risk:medium` `depends:[S01,S02]`
  > After this: multi-update PR review flows remain inspectable, stable, and trustable across success, partial, and failure paths.

## Boundary Map

### S01 → S02

Produces:
- publication lifecycle state model for stable/reconciled summary/check/inline outputs
- explicit publication reconciliation rules across reruns and head-SHA changes
- persisted inline publication identities needed for cleanup/update behavior

Consumes:
- M001 review engine, runtime, and publisher foundations

### S01 → S03

Produces:
- repeatable publication reconciliation behavior under automated and manual reruns
- lifecycle diagnostics surfaces for publication state inspection

Consumes:
- M001 runtime and inspection surfaces
