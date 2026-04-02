# S03 Research — Local CLI review parity

**Milestone:** M001  
**Slice:** S03 — Local CLI review parity  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Prove that developers can run OpenReview locally against staged, working-tree, or branch diffs using the same shared review engine, provider configuration, and output contracts already exercised by the GitHub flow.

## Requirements this slice owns

Primary ownership for this research:

- **R003 — Local diff review CLI**

This slice also reuses and validates earlier M001 work:

- shared review request/result contracts from S01
- repo-aware review policy from S02
- provider/config behavior from S01

---

## Executive recommendation

Implement S03 as a thin local adapter over the existing shared review boundary, not as a second review system.

Recommended order:

1. **Write the CLI contract tests first** so staged/worktree/branch expectations are executable before command parsing and git integration expand.
2. **Add a local git diff collector** that produces the same canonical `ReviewRequest` shape already used by the GitHub flow.
3. **Add a small CLI entrypoint and shared renderer** so local output stays aligned with the GitHub result contract rather than inventing a separate presentation model.
4. **Close the slice with a verify script and manual UAT path** proving local execution parity through the real CLI entrypoint.

The current codebase already gives S03 most of what it needs:

- `src/review/*` is the shared execution core
- `src/config/repo-config.ts` provides the first repo-policy shape
- `src/github/review-request.ts` shows how policy shaping should happen before prompt construction
- `src/github/publisher.ts` already reveals a stable rendering vocabulary for success/partial/failure findings and diagnostics

What is still missing is the local adapter layer:

- git diff/file collection
- CLI argument parsing
- local review request builder
- shared local renderer / exit-code policy

---

## Key findings

### 1) S03 should reuse the shared review contracts directly

The current `ReviewRequest` / `ReviewResult` boundary is already the correct seam for local parity.

S03 should avoid:

- a GitHub-specific local format
- a second prompt path
- a CLI-only result contract

Instead, the CLI should build the same `ReviewRequest` shape, including repo policy where available, and pass it through `createReviewEngine()`.

### 2) The missing work is adapter code, not core review logic

What S03 still needs is localized and mechanical:

- collect diffs/files from git for three modes:
  - staged
  - working tree
  - branch vs branch or base ref
- shape those into the canonical request
- render the resulting review output for a terminal user

The provider path, prompt building, validation, and degraded/failure normalization already exist and should not be reimplemented.

### 3) CLI output should share rendering semantics with GitHub publication

The CLI does not need to reuse GitHub markdown exactly, but it should reuse the same semantic sections:

- overall status
- summary
- findings with path/line/severity
- diagnostics for degraded/failure cases

A small shared renderer module is preferable to duplicating formatting in both the publisher and the CLI.

### 4) Repo policy should influence local reviews too

S02 introduced `.openreview.yml` and `ReviewRequest.reviewPolicy`. S03 should read the same repo config locally so GitHub and CLI review behavior stay aligned.

That implies:

- local config loader from filesystem
- path filtering and limit application before provider execution
- parity with the repo policy semantics already applied in the GitHub path

### 5) Git integration should stay small and explicit

There is no existing CLI or git helper in the repo today.

Lowest-risk S03 path:

- use direct `git` commands via child-process execution
- parse only the minimum needed outputs
- keep the local diff collector isolated in its own module
- prefer deterministic text commands over shell-heavy pipelines

### 6) The first CLI should stay intentionally small

The minimum useful command surface is enough for S03:

- staged diff review
- working tree review
- branch/base diff review
- explicit path or mode flags only if they materially affect parity proof

This is not the slice to build a rich TUI or broad command framework.

---

## Existing code and patterns

- `src/review/contracts.ts` — canonical request/result boundary to reuse directly.
- `src/review/review-engine.ts` — shared engine already normalizes degraded/failure outcomes correctly.
- `src/review/prompt.ts` — prompt construction should remain centralized.
- `src/config/repo-config.ts` — local CLI should reuse the same repo-policy schema.
- `src/github/review-request.ts` — shows the current policy-aware request shaping pattern; S03 should mirror it for local diffs.
- `src/github/publisher.ts` — current user-visible rendering semantics for findings/diagnostics; extract or mirror carefully instead of drifting.

## Constraints

- Preserve D004/D017/D020: provider abstraction, degraded/failure normalization, and policy application must stay on the shared review boundary.
- Do not make the CLI a parallel review engine.
- Keep the first local command surface intentionally small and testable.

## Common pitfalls

- **Letting CLI output drift from GitHub semantics** — share or mirror one rendering vocabulary.
- **Parsing too much git state ad hoc in the CLI entrypoint** — isolate diff collection in a focused local adapter module.
- **Skipping repo policy locally** — the whole slice exists to prove parity, so `.openreview.yml` must shape local requests too.
- **Overbuilding the command surface** — prove staged/worktree/branch review first; save richer UX for later.

## Open risks

- Git command output differences across staged/worktree/branch modes can create subtle request-shaping bugs.
- Large local diffs may need the same practical limits/truncation discipline already used in the GitHub path.
- Rendering/exit-code choices can become sticky API decisions if not kept deliberately small.

## Skills discovered

| Technology | Skill | Status |
|------------|-------|--------|
| TypeScript / Node backend | built-in scout / researcher / worker agents | available |
| CLI / git local review parity | none project-specific | none found |

## Sources

- Current shared review/runtime implementation under `src/review/*`, `src/config/repo-config.ts`, and `src/github/review-request.ts`
- Milestone/requirement ownership from `.gsd/REQUIREMENTS.md`, `.gsd/milestones/M001/M001-ROADMAP.md`, and `.gsd/DECISIONS.md`
- Parallel S03 research pass from scout/researcher/worker subagents executed on 2026-04-02
