# M002/S03 UAT — Repeated-flow diagnostics and trust proof

## Goal

Prove that repeated PR review flows stay understandable across success, partial, and failure outcomes.

## Preflight

1. `npm run typecheck`
2. `npm run verify:m002`
3. `npm run inspect:runs`

## Sandbox flow

1. Use a sandbox PR with OpenReview already installed from M001.
2. Run one review that completes successfully.
3. Trigger a rerun that degrades (for example by forcing a malformed provider response path or controlled degraded fixture path).
4. Trigger another rerun that fails.
5. Confirm across all three runs:
   - stable summary/check surfaces remain understandable
   - local inspection surfaces retain each run’s status/outcome/error details
   - repeated outcomes are comparable without reading backend code
6. If using focused commands, confirm any `pathScope` override remains visible in logs or persisted request state.

## Pass criteria

- repeated success/partial/failure outcomes remain distinguishable
- local and GitHub-visible diagnostics explain why runs differ
- lifecycle state remains inspectable for every repeated run
