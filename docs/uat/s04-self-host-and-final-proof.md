# S04 UAT — Self-host path and final integration proof

## Goal

Prove the full M001 system through one supported self-host path:

- the hosted runtime boots from the documented start path
- `/healthz` responds over HTTP
- a signed webhook can be delivered to the running server
- persisted run/publication state is inspectable locally
- the local CLI path works from the same assembled system

## Supported self-host path

The supported M001 self-host path is:

1. create a `.env` file from `.env.example`
2. install dependencies
3. build the project
4. start the server with `npm run start`
5. inspect health/state with `/healthz` and `npm run openreview -- inspect runs`

Optional packaging proof:

- `docker compose up --build`

## Local preflight

1. `npm run typecheck`
2. `npm run verify:s01`
3. `npm run verify:s02`
4. `npm run verify:s03`
5. `npm run verify:m001`

## Manual self-host flow

1. Copy `.env.example` to `.env` and fill in real values.
2. Create the SQLite data directory if needed.
3. Start the service:
   - `npm run build`
   - `npm run start`
4. Confirm health:
   - `curl http://localhost:3000/healthz`
5. Confirm local inspection works:
   - `npm run openreview -- inspect runs`
6. Deliver a real or sandbox signed webhook to the running service.
7. Confirm the review run appears in `inspect:runs` and the GitHub-visible summary/check surfaces behave as documented in S01/S02.
8. In a local git repo with `.openreview.yml`, run:
   - `npm run openreview -- review --staged --cwd <repo>`
   - `npm run openreview -- review --worktree --cwd <repo>`
   - `npm run openreview -- review --committed --base main --cwd <repo>`
9. Confirm all modes render findings/diagnostics locally and do not leak secrets.

## Pass criteria

- The documented build/start path boots the server successfully.
- `/healthz` responds over HTTP.
- Signed webhook delivery reaches the running service and persists run/publication state.
- `npm run openreview -- inspect runs` reflects the same state visible in GitHub surfaces.
- The local CLI path works from the assembled system in staged/worktree/committed modes.
- No secrets appear in logs, CLI output, comments, checks, or inspection output.
