# M001: Review Core — Context

**Gathered:** 2026-04-02
**Status:** Ready for planning

## Project Description

OpenReview is an open-source AI code review product for GitHub pull requests and local diffs. The first milestone establishes the core product loop: install a GitHub App, connect a hosted backend, run an OpenRouter-first review with BYOK credentials, publish actionable inline comments plus a PR summary, and reuse the same review engine from a local CLI.

## Why This Milestone

This milestone proves the product is real. Without a working GitHub review loop, visible review output, and a local CLI path sharing the same engine, OpenReview would still be an idea rather than a usable reviewer. M001 also needs to prove the hybrid OSS posture is credible by shipping at least one real self-hostable path rather than deferring deployability indefinitely.

## User-Visible Outcome

### When this milestone is complete, the user can:

- install OpenReview on a GitHub repository, open or update a pull request, and receive bug/risk-focused inline comments plus a PR summary
- run OpenReview locally against staged, working-tree, or branch diffs using the same provider-backed review engine

### Entry point / environment

- Entry point: GitHub App, hosted review service, and CLI command
- Environment: GitHub + production-like service environment + local git repository
- Live dependencies involved: GitHub App/webhooks, GitHub PR APIs, model provider APIs, local git repository

## Completion Class

- Contract complete means: the GitHub review loop, CLI review loop, config path, provider path, and review output contracts exist with tests, fixtures, and real implementations
- Integration complete means: a real GitHub App installation, live webhook flow, provider-backed review run, PR comment/status publication, and local CLI run all work against the same shared review engine
- Operational complete means: one supported self-host deployment path can boot, load config/secrets, receive webhooks, and surface review success/failure clearly

## Final Integrated Acceptance

To call this milestone complete, we must prove:

- a real pull request in a connected GitHub repository triggers OpenReview automatically and results in a visible check status, PR summary, and inline review findings
- a maintainer can manually trigger or rerun a review and see repo instructions/path controls affect the result
- a developer can run a local CLI review in the same repo using the same provider config/review engine, and the self-host path is real enough that the assembled system can be exercised outside pure fixtures

## Risks and Unknowns

- GitHub App auth, webhook intake, and PR review publication may be trickier than the model call itself — if this path is wrong, the whole product shape changes
- Review quality may feel noisy or generic without repo instructions, path controls, and a strict bug/risk contract — this can invalidate trust early
- GitHub flow and CLI flow could diverge into separate systems if the shared review request/result contract is not established early
- The hybrid OSS/self-host promise can become hand-wavy unless M001 proves at least one real deployable path
- Runtime stack is not yet locked — TypeScript/Node is likely attractive for ecosystem ergonomics, but this should be confirmed during planning rather than assumed blindly

## Existing Codebase / Prior Art

- repository root (`.gitignore` only) — this is a greenfield codebase with no existing implementation constraints beyond git scaffolding
- `https://github.com/opencode-ai/opencode` — reference for provider registry, BYOK configuration, and local CLI product patterns
- `https://docs.coderabbit.ai` — reference for expected review-product surfaces such as PR reviews, commands, configuration, and CLI review
- `https://docs.github.com/en/apps/overview` — confirms GitHub Apps as the preferred GitHub integration shape for repo-scoped automation

> See `.gsd/DECISIONS.md` for all architectural and pattern decisions — it is an append-only register; read it during planning, append to it during execution.

## Relevant Requirements

- R001 — establish the GitHub App connection model
- R002 — prove the hosted PR review execution path
- R003 — establish the local CLI review loop
- R004 — keep provider credentials BYOK
- R005 — start OpenRouter-first but preserve provider abstraction
- R006 — enforce actionable inline comments plus PR summary
- R007 — support automatic, manual, and command-based review triggers
- R008 — introduce repo instructions and basic controls
- R009 — surface failures and partial failures clearly in GitHub
- R010 — prove a real self-hostable path for the OSS core

## Scope

### In Scope

- GitHub App installation, webhook intake, and repo-scoped review execution
- hosted review orchestration for pull requests
- OpenRouter-first provider execution with BYOK credentials
- shared review request/result contracts reused by GitHub and CLI flows
- local CLI review for staged/worktree/branch diffs
- inline findings, PR summary, basic PR commands, and repo config/path controls
- visible success/failure/partial-failure reporting in GitHub
- one real self-hostable path for the assembled system

### Out of Scope / Non-Goals

- deep repository indexing or long-term memory beyond repo config/instructions
- multi-host support beyond GitHub
- dashboard/admin surface
- broad native provider coverage beyond the initial OpenRouter-first proof path
- advanced autofix/code-mod workflows
- general-purpose coding-agent/chat product parity with OpenCode

## Technical Constraints

- The first version must stay bug/risk-focused rather than trying to be an all-purpose style/refactor bot
- Provider flexibility matters, but early implementation should avoid broad adapter scope before one path works end to end
- Failure states must be visible in GitHub, not buried only in service logs
- The GitHub and CLI paths should share core review contracts and engine logic to avoid duplicate systems
- The roadmap must include a final integration slice because the milestone crosses multiple runtime boundaries

## Integration Points

- GitHub Apps / PR APIs — app installation, webhook events, PR diff retrieval, status reporting, comments, and commands
- OpenRouter — first provider execution path and model routing surface
- local git repository — diff collection for staged/worktree/branch review
- service runtime / deployment environment — self-host path, secret loading, startup, and webhook handling

## Open Questions

- What runtime stack should own the first implementation? — TypeScript/Node currently looks like the most practical default, but this needs explicit planning validation
- What persistence model is needed in M001? — likely minimal state for review runs, command handling, and duplicate suppression, but exact scope is still open
- How opinionated should repo config be in the first milestone? — enough for instructions, path controls, and limits, without turning into a full policy system
