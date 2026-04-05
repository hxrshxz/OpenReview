# M003/S03 UAT — Compose-based self-host operations

## Goal

Prove one clearly supported self-host path for OpenReview:

- build and start with `docker compose up --build`
- verify separate liveness and readiness surfaces
- inspect redacted runtime/provider config without reading source code
- restart the stack and confirm operational inspection still works

## Supported self-host path

The supported M003/S03 self-host path is:

1. copy `.env.example` to `.env`
2. set the provider-specific values you actually want to run
3. start with `docker compose up --build`
4. inspect:
   - `curl http://localhost:3000/healthz`
   - `curl http://localhost:3000/readyz`
   - `curl http://localhost:3000/configz`
   - `docker compose exec -T openreview node dist/src/cli/index.js inspect config`
   - `docker compose exec -T openreview node dist/src/cli/index.js inspect runs`

## Local preflight

1. `npm run typecheck`
2. `npm test -- tests/integration/m003-s03-self-host-ops.test.ts`
3. `npm run verify:m003-s03`

## Manual compose flow

1. Copy `.env.example` to `.env`.
2. Set your chosen provider values. Example for Anthropic:
   - `OPENREVIEW_PROVIDER=anthropic`
   - `ANTHROPIC_BASE_URL=https://api.anthropic.com`
   - `ANTHROPIC_API_KEY=<real key>`
   - `ANTHROPIC_MODEL=<chosen Claude model>`
3. Start the stack:
   - `docker compose up --build`
4. Confirm liveness:
   - `curl http://localhost:3000/healthz`
5. Confirm readiness:
   - `curl http://localhost:3000/readyz`
6. Confirm redacted config inspection:
   - `curl http://localhost:3000/configz`
   - verify the selected provider/model and configured booleans are present
   - verify no secrets, private keys, or raw tokens appear
7. Confirm container-local inspection works:
   - `docker compose exec -T openreview node dist/src/cli/index.js inspect config`
   - `docker compose exec -T openreview node dist/src/cli/index.js inspect runs`
8. Restart the service:
   - `docker compose restart openreview`
9. Re-run `/readyz` and the inspection commands and confirm they still work.

## Pass criteria

- `docker compose up --build` boots the supported stack successfully.
- `/healthz` returns 200 and `/readyz` returns 200 only when the runtime is actually ready.
- `/configz` and `openreview inspect config` expose only redacted runtime/provider metadata.
- `openreview inspect runs` remains usable before and after restart.
- No secrets, API keys, or private keys appear in any inspection surface.
