# S03 UAT — Local CLI review parity

## Goal

Prove the local CLI path behaves like the shared OpenReview engine path:

- staged diff review works
- working-tree review works
- branch diff review works
- `.openreview.yml` shapes the local review request
- local output shows status, findings, and diagnostics clearly

## Prerequisites

- The repo has the S03 CLI path available locally
- `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` are configured if running against the real provider path
- A local git repository with at least one committed baseline and some staged/worktree/branch changes to review

## Suggested local repo config

Create `.openreview.yml` in the local repo root:

```yaml
instructions: Focus on auth and webhook edge cases.
paths:
  include:
    - src/github/**
  exclude:
    - docs/**
limits:
  maxFiles: 50
  maxDiffLines: 1200
```

## Local preflight

1. `npm run verify:s03`
2. `npm run typecheck`

## Manual flow

1. In a local repo, make and stage a change under a path covered by `.openreview.yml`.
2. Run:
   - `npm run openreview -- review --staged --cwd <repo>`
3. Confirm:
   - the command exits successfully
   - output contains `OpenReview`
   - output includes summary/findings/diagnostics sections when applicable
4. Make an unstaged change and run:
   - `npm run openreview -- review --worktree --cwd <repo>`
5. Create a feature branch with a committed change and run:
   - `npm run openreview -- review --branch main --cwd <repo>`
6. Confirm the findings stay focused on files allowed by `.openreview.yml`.
7. If you intentionally provoke a degraded/failure path, confirm diagnostics are visible locally and secrets are not echoed.

## Pass criteria

- staged, worktree, and branch modes all execute through the local CLI
- repo config shapes the review request locally
- local output is readable and includes the expected findings/diagnostics
- degraded/failure cases are explicit and inspectable
- no provider secrets appear in CLI output
