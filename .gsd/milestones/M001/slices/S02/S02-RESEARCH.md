# S02 Research — Inline findings, commands, and repo controls

**Milestone:** M001  
**Slice:** S02 — Inline findings, commands, and repo controls  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Extend the proven S01 loop so OpenReview can:

- publish inline diff-mapped findings to the pull request
- load repo-level instructions and path controls that shape review behavior
- respond to basic PR comment commands for manual/focused reruns

## Requirements this slice owns

Primary ownership for this research:

- **R006 — Actionable review output**
- **R007 — Automatic, manual, and command-based review triggers**
- **R008 — Repo instructions and basic review controls**

This slice also strengthens the GitHub-visible trust loop established in S01 and feeds the final self-host proof in S04.

---

## Executive recommendation

Implement S02 as four focused increments on top of the S01 runtime instead of widening the architecture:

1. **Add repo config loading + policy shaping first** so the review engine has the right instructions, path scope, and limits before any new publication surfaces are added.
2. **Add inline finding publication next** behind a narrow GitHub publisher extension that can translate canonical findings into diff-mapped PR review comments without disturbing the stable summary/check lifecycle from S01.
3. **Add PR comment command parsing and rerun routing after publication works** so manual and focused reruns exercise the same persisted run state and publication surfaces.
4. **Close the slice with composed verification** that proves repo config changes outcomes, inline comments are anchored correctly, and manual commands rerun the right scope.

This keeps S02 aligned with the existing architecture:

- reuse the canonical `ReviewRequest` / `ReviewResult` contracts from `src/review/*`
- extend the current GitHub client/publisher seams rather than leaking Octokit deeper into the codebase
- preserve S01’s stable check-run + sticky-summary behavior while adding inline comments as a separate publication layer

---

## Key findings

### 1) S01 already provides the right seams — S02 should extend them, not replace them

Useful extension points already exist:

- `src/review/contracts.ts` and `src/review/review-engine.ts` — shared request/result boundary
- `src/github/app-client.ts` — current installation-scoped GitHub read client seam
- `src/github/publisher.ts` — current publication seam for checks + sticky summary
- `src/storage/sqlite.ts` — persisted run/publication state
- `src/http/server.ts` — single runtime composition entrypoint

Recommendation:

- keep read-side GitHub context gathering in `app-client.ts`
- add a narrow write-side extension for inline review comments and PR comment reads
- keep publication orchestration in `publisher.ts`
- keep rerun/command orchestration in jobs/github-specific modules, not in the HTTP layer

### 2) Repo controls must shape the review request before the provider call

If repo instructions/path rules are bolted on after review execution, they won’t meaningfully influence output quality.

S02 should load repo controls before prompt construction and provider execution, including:

- instructions text
- include/exclude path scope
- trigger behavior for auto/manual/command reruns
- practical file/size limits

The cleanest path is to extend the canonical review request with a review-policy/config section rather than inventing a second policy pipeline.

### 3) Inline publication should be a separate surface from the stable summary/check

S01 proved that summary/check publication should stay stable across reruns. S02 should preserve that and add inline comments as a parallel surface.

Practical rule:

- keep one stable summary comment
- keep one stable `OpenReview` check run
- add inline comments only for actionable findings that can be mapped to diff positions

Do not collapse inline comments into the summary publisher. Keep them behind dedicated publication logic so diff mapping failures stay localized and inspectable.

### 4) Diff mapping is the highest-risk implementation seam in S02

Current findings only carry `path` and `line`. GitHub inline review comments need valid diff positions/line anchors. That means S02 must add a deterministic mapping layer from canonical findings to GitHub review comment coordinates using PR diff/file data.

Execution order implication:

- prove mapping with targeted tests before wiring command-triggered reruns
- fail gracefully when a finding cannot be mapped instead of breaking the whole publication flow
- expose unmapped/degraded findings in summary diagnostics so failures remain visible

### 5) PR commands should reuse the same runner/publisher flow, not bypass it

Manual commands and focused reruns are part of R007, but they should not create a second review path.

Recommendation:

- parse commands from PR issue comments
- translate them into the same persisted run/request flow used by auto webhook triggers
- record enough trigger metadata to explain why a run happened
- keep command syntax intentionally small in S02 (rerun / focus path scope)

### 6) Minimal additional persistence is enough

`src/storage/sqlite.ts` already stores deliveries, runs, and publications. S02 likely only needs lightweight additions, not a new state model.

Likely additions:

- optional trigger metadata on review runs (`automatic`, `manual`, `command`)
- storage for inline review publication ids if update/cleanup behavior needs them
- persisted config snapshot or effective policy summary when that materially helps debugging

### 7) The highest-risk gap is implementation order, not missing infrastructure

The codebase now has a real runtime, verification loop, and GitHub seams. The main S02 risk is thrash from implementing too many user-visible behaviors at once.

Lowest-thrash order:

1. repo config contracts/tests
2. policy-aware request shaping/prompt context
3. inline diff mapping + publication
4. PR command parsing + rerun integration
5. composed verify/UAT proof

---

## Existing code and patterns

- `src/review/contracts.ts` — canonical review request/result types; extend this instead of creating a second review payload shape.
- `src/review/prompt.ts` — current prompt construction seam; repo instructions and controls should flow through here after request shaping.
- `src/github/app-client.ts` — current installation-scoped GitHub read boundary; extend narrowly for repo config fetches and command-source reads if needed.
- `src/github/publisher.ts` — stable summary/check publisher; preserve this lifecycle and add inline comment publication alongside it.
- `src/storage/sqlite.ts` — current durable run/publication source of truth; add only the extra state S02 truly needs.
- `src/http/server.ts` — composed runtime entrypoint; command-trigger wiring should land here through explicit composition, not ad hoc route logic.

## Constraints

- Preserve D014/D019: one stable summary comment and one stable check-run across reruns.
- Preserve D005: output stays bug/risk-focused; S02 should not become a style/nit workflow.
- Preserve the shared engine boundary so S03 can reuse the same request/result model.
- Keep failure visibility GitHub-visible; unmapped findings or command/config issues must degrade explicitly, not disappear silently.

## Common pitfalls

- **Mixing inline publication into the summary lifecycle** — keep inline comments as a separate publication surface so mapping failures do not break check/comment updates.
- **Applying repo controls after review execution** — shape the request/prompt first so controls actually affect model output.
- **Adding command handling as a second orchestration path** — translate commands into the same review-run flow used by automatic triggers.
- **Depending on mutable GitHub diff state without persistence/diagnostics** — persist enough run/publication metadata to explain why a finding mapped or failed to map.

## Open risks

- GitHub diff-position mapping may expose edge cases around moved lines, truncated patches, or findings that reference lines outside the current PR diff.
- Focused command reruns may need more request/policy metadata than S01 currently persists.
- Repo config semantics can sprawl if S02 does not keep the first schema intentionally small.

## Skills discovered

| Technology | Skill | Status |
|------------|-------|--------|
| TypeScript / Fastify / GitHub App backend | built-in scout / researcher / worker agents | available |
| Frontend / SwiftUI / deep debugging skills | bundled skills | available but not primary for S02 |
| GitHub inline review / repo policy / command handling | none project-specific | none found |

## Sources

- S01 runtime/publisher/persistence seams (source: local repo files under `src/github/*`, `src/review/*`, `src/storage/sqlite.ts`, `src/http/server.ts`)
- Requirement ownership and milestone slice boundaries (source: `.gsd/REQUIREMENTS.md`, `.gsd/milestones/M001/M001-ROADMAP.md`, `.gsd/DECISIONS.md`)
- Parallel S02 research pass from scout/researcher/worker subagents executed on 2026-04-02
