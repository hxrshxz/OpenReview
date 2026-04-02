# M002/S02 UAT — Focused commands and effective repo controls

## Goal

Prove that focused PR commands can override effective review scope through the shared runtime path and that the resulting scope remains inspectable.

## Preflight

1. `npm run typecheck`
2. `npm run verify:m002-s02`
3. `npm run inspect:runs`

## Sandbox flow

1. Use a sandbox repo with OpenReview installed and a repo config that includes one default path scope.
2. Open a PR that changes both in-scope and out-of-scope files.
3. Post a focused command such as:
   - `/openreview review path src/review/**`
4. Confirm the rerun is accepted and the stable summary/check surfaces remain reused.
5. Confirm the effective focused scope is visible through the resulting review output and/or persisted run inspection.
6. Confirm local `inspect:runs` shows the effective `reviewPolicy.paths.include` for the focused rerun.

## Pass criteria

- focused command rerun goes through the shared runtime path
- effective scope changes from repo default to the command override
- stable publication lifecycle remains intact
- the effective focused scope is inspectable without reading backend code
