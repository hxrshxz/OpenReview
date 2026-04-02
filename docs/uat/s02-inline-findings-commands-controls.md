# S02 UAT — Inline findings, commands, and repo controls

## Goal

Prove the S02 review loop on a sandbox repository:

- repo config changes review behavior
- actionable findings publish as inline PR comments
- one stable summary comment and one stable `OpenReview` check remain in place across reruns
- a maintainer PR command triggers a rerun through the same flow

## Prerequisites

- S01 runtime already working against a sandbox GitHub App install
- OpenReview running with real env config and webhook reachability
- A sandbox repository where you can commit `.openreview.yml`

## Suggested sandbox repo config

Create `.openreview.yml` in the PR branch with a minimal config such as:

```yaml
instructions: Focus on auth and webhook edge cases.
paths:
  include:
    - src/github/**
  exclude:
    - docs/**
triggers:
  automatic: true
  commands: true
limits:
  maxFiles: 50
  maxDiffLines: 1200
```

## Local preflight

1. `npm run verify:s01`
2. `npm run verify:s02`
3. `npm run inspect:runs`
4. `curl http://localhost:3000/healthz`

## Sandbox flow

1. Open or update a pull request that changes a file covered by `.openreview.yml` path scope.
2. Confirm the `OpenReview` check appears and transitions through `in_progress` to a terminal state.
3. Confirm exactly one sticky summary comment exists on the PR.
4. Confirm one or more actionable findings appear as inline PR review comments when the finding can be mapped to the current diff.
5. Confirm files outside the configured path scope are not driving the reported review focus.
6. Post a supported PR command comment, e.g.:
   - `/openreview rerun`
   - `/openreview review path src/github/**`
7. Confirm the command triggers a rerun without creating a second sticky summary comment or a second check-run surface.
8. Confirm the rerun updates the same summary/check surfaces and can produce fresh inline comments.
9. Inspect `npm run inspect:runs` and verify the new run/publication records match the GitHub-visible behavior.

## Pass criteria

- Repo instructions/path controls visibly shape the review
- Inline comments are published for mappable findings
- Stable summary/check surfaces are reused across reruns
- Supported PR commands trigger the shared review flow
- Local inspection surfaces match the GitHub-visible result
- No secrets appear in comments, checks, logs, or inspection output

## Notes

- If inline comments do not appear, inspect persisted publication state before changing code.
- If a command comment is ignored or fails, verify the exact comment text and webhook event type first.
