# M001: Review Core

**Vision:** Deliver the first deployable OpenReview system: a GitHub App-backed, OpenRouter-first reviewer with a shared local CLI path, repo instructions, actionable inline findings, visible GitHub success/failure reporting, and a real minimal self-hostable path.

## Success Criteria

- A user can install OpenReview’s GitHub App on a repository, open or update a pull request, and receive a PR summary plus inline bug/risk comments generated through a BYOK OpenRouter-backed review run.
- A user can trigger reviews automatically and manually, including basic PR comment commands for rerun/focus workflows.
- A developer can run a local CLI command against staged, working-tree, or branch diffs and get results from the same review engine used by the GitHub flow.
- Repo-level instructions, path controls, and basic limits influence both GitHub and CLI review behavior.
- Review failures or partial failures appear in GitHub as a check status plus explicit summary note, and the self-host path is documented and proven in a production-like environment.

## Key Risks / Unknowns

- GitHub App auth, webhook intake, and PR review publishing may be harder than the model call itself — if this fails, the entire hosted product loop is invalidated.
- Review quality could feel noisy or generic without repo instructions, path controls, and a strict bug/risk contract — poor trust early can poison the product.
- GitHub and CLI review paths could drift into two different systems if the shared review request/result contract is not established and reused.
- The hybrid OSS/self-host promise can become hand-wavy unless the first milestone proves one real deployable path.

## Proof Strategy

- GitHub App auth / webhook / PR publishing risk → retire in S01 by proving a real PR event causes OpenReview to fetch diff context, call OpenRouter, set a check status, and post a PR summary.
- Review quality / noise risk → retire in S02 by proving repo instructions, path controls, inline diff-mapped findings, and manual PR commands shape a real review outcome.
- Shared-engine parity risk → retire in S03 by proving the same review request/result contract and provider path drive local staged/worktree/branch reviews.
- Hybrid/self-host credibility risk → retire in S04 by proving one documented self-host deployment can receive a live webhook, run a review, surface status, and support the CLI path.

## Verification Classes

- Contract verification: tests, fixtures, schema checks, CLI contract checks, and artifact-level verification of shared review interfaces
- Integration verification: real GitHub App installation, live webhook handling, PR diff retrieval/publication, OpenRouter-backed review execution, and local git diff review
- Operational verification: self-host boot path, config/secret loading, service health/readiness, restart behavior, and observable failure reporting
- UAT / human verification: install the app on a real repo, open/update a PR, inspect comment usefulness, and run a local review command in the same repo

## Milestone Definition of Done

This milestone is complete only when all are true:

- all slice deliverables are complete
- the GitHub App, hosted backend, provider path, repo config path, and CLI path are actually wired together
- the real GitHub App and CLI entrypoints exist and are exercised
- success criteria are re-checked against live behavior, not just file artifacts
- at least one self-host deployment path proves the assembled system works end to end in a production-like environment

## Requirement Coverage

- Covers: R001, R002, R003, R004, R005, R006, R007, R008, R009, R010
- Partially covers: none
- Leaves for later: R020, R021, R022, R023, R024, R025
- Orphan risks: none

## Slices

- [x] **S01: GitHub App review loop** `risk:high` `depends:[]`
  > After this: a connected test repository can install the GitHub App, open or update a PR, and receive a check status plus PR summary from a BYOK OpenRouter-backed review run.

- [x] **S02: Inline findings, commands, and repo controls** `risk:medium` `depends:[S01]`
  > After this: the PR flow can emit diff-mapped inline bug/risk comments, respect repo instructions/path controls, and respond to basic manual PR commands.

- [x] **S03: Local CLI review parity** `risk:medium` `depends:[S01]`
  > After this: a developer can review staged/worktree/branch diffs locally with the same review request contract, provider config, and finding renderer used by the GitHub flow.

- [ ] **S04: Self-host path and final integration proof** `risk:medium` `depends:[S02,S03]`
  > After this: a documented self-host deployment can run the assembled GitHub App + backend + CLI system end to end with observable success/failure surfaces in a real environment.

## Boundary Map

### S01 → S02

Produces:
- GitHub App auth/session and webhook intake contract for pull request review events
- canonical `ReviewRequest` shape built from repository metadata, PR diff context, changed files, provider/model selection, and repo config inputs
- canonical `ReviewResult` shape containing summary status, findings, diagnostics, and publication metadata
- GitHub reporting adapter that can create or update a PR summary comment and check status/check run
- provider config loader and OpenRouter execution adapter for the first live review path

Consumes:
- nothing (first slice)

### S01 → S03

Produces:
- shared `ReviewRequest` / `ReviewResult` contracts reusable outside GitHub
- provider config loading and OpenRouter execution path reusable by CLI
- normalized review renderer interfaces for summary/finding output

Consumes:
- nothing (first slice)

### S02 → S04

Produces:
- repo config schema for instructions, path scope, trigger policy, and basic review limits
- inline finding publication flow mapped to pull-request diff positions
- PR command parsing and rerun entrypoints for manual/focused review invocation
- review publication lifecycle rules for summary + inline outputs

Consumes from S01:
- `ReviewRequest` builder from GitHub PR context
- `ReviewResult` contract and GitHub reporting adapter
- OpenRouter-backed review execution path

### S03 → S04

Produces:
- CLI command contract for staged, working-tree, and branch review
- local diff collector → `ReviewRequest` adapter
- shared output renderer / exit-code behavior for local review runs

Consumes from S01:
- shared `ReviewRequest` / `ReviewResult` contracts
- provider config loader and OpenRouter execution path
- normalized review renderer interfaces
