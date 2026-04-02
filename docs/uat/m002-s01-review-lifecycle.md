# M002/S01 UAT — Review publication lifecycle and duplicate suppression

## Goal

Prove that repeated PR updates and reruns reconcile GitHub review surfaces instead of creating stale or duplicate inline publication.

## Preflight

1. `npm run typecheck`
2. `npm run verify:m002-s01`
3. `npm run inspect:runs`

## Sandbox flow

1. Use a sandbox repo with OpenReview already installed from M001.
2. Open a PR that produces at least one inline finding.
3. Confirm one stable summary comment and one stable `OpenReview` check exist.
4. Push another commit that keeps the same general issue present.
5. Confirm:
   - the summary/check surfaces are updated, not duplicated
   - stale inline comments from the prior head are removed or superseded
   - only the current inline findings remain active on the latest head
6. Inspect local state with `npm run inspect:runs` and confirm older publication rows show supersession state rather than disappearing silently.

## Pass criteria

- repeated PR reviews do not spam duplicate stable surfaces
- stale inline publication is reconciled explicitly
- lifecycle state remains inspectable locally
