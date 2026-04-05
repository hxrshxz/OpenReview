# S03 UAT — Local CLI review parity

## Goal

Prove the local CLI path behaves like the shared OpenReview engine path:

- staged diff review works
- working-tree review works
- committed diff review works
- all-tracked-changes review works
- the public `openreview review` command help matches the shipped scope surface
- machine-readable JSON output works for committed review
- deterministic agent output works for all review
- `.openreview.yml` shapes the local review request
- local output shows status, findings, and diagnostics clearly

## Prerequisites

- The repo has the S03 CLI path available locally
- `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` are configured if running against the real provider path
- A local git repository with at least one committed baseline and some staged/worktree/committed changes to review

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

`npm run verify:s03` automatically checks the shipped public CLI parity surface for:

- `openreview review --staged`
- `openreview review --worktree`
- `openreview review --committed --base main --format json`
- `openreview review --all --base main --format agent`
- `openreview review --help`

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
   - `npm run openreview -- review --committed --base main --cwd <repo>`
6. Add an unstaged tracked change on top of that branch and run:
   - `npm run openreview -- review --all --base main --cwd <repo>`
7. Confirm the findings stay focused on files allowed by `.openreview.yml`.
8. Verify help and output UX locally when needed beyond the automated `verify:s03` checks:
   - `npm run openreview -- review --help`
   - `npm run openreview -- review --all --base main --format json --cwd <repo>`
   - `npm run openreview -- review --worktree --format agent --cwd <repo>`
9. If you intentionally provoke a degraded/failure path, confirm diagnostics are visible locally and secrets are not echoed.

## Pass criteria

- staged, worktree, committed, and all modes all execute through the public `review` command
- repo config shapes the review request locally
- local output is readable and includes the expected findings/diagnostics
- help text and usage errors point to the supported `review` command surface
- json and agent output modes stay available on the shipped public `review` surface
- degraded/failure cases are explicit and inspectable
- no provider secrets appear in CLI output
