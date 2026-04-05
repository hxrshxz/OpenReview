# M003/S01 UAT — Provider selection and normalized adapter contract

## Goal

Prove that OpenReview can switch provider paths without changing the GitHub or CLI review contract:

- the hosted runtime can execute through OpenRouter
- the local CLI can execute through an OpenAI-compatible provider path
- diagnostics clearly show which provider/model handled the review
- no provider secrets appear in logs, comments, checks, CLI output, or inspection state

## Local preflight

1. `npm run typecheck`
2. `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/integration/m003-s01-provider-selection.test.ts`
3. `npm run verify:m003-s01`

## Manual provider-switch flow

1. Copy `.env.example` to `.env`.
2. For the OpenRouter path, set:
   - `OPENREVIEW_PROVIDER=openrouter`
   - `OPENROUTER_API_KEY=<real key>`
   - `OPENROUTER_MODEL=<chosen model>`
3. Start the service and confirm health/state surfaces still work:
   - `npm run build`
   - `npm run start`
   - `curl http://localhost:3000/healthz`
   - `npm run openreview -- inspect runs`
4. Deliver a real or sandbox signed webhook and confirm the resulting run shows OpenRouter diagnostics in `inspect runs`.
5. Stop the service, switch `.env` to the OpenAI-compatible path, and set:
   - `OPENREVIEW_PROVIDER=openai-compatible`
   - `OPENAI_COMPAT_BASE_URL=<provider base url ending in /v1 if applicable>`
   - `OPENAI_COMPAT_API_KEY=<real key>`
   - `OPENAI_COMPAT_MODEL=<chosen model>`
   - `OPENAI_COMPAT_PROVIDER_NAME=<label to render in diagnostics, e.g. openai>`
6. In a local git repo with staged changes, run:
   - `npm run openreview -- review --staged --cwd <repo>`
7. Confirm the CLI output renders the selected provider/model and still uses the same OpenReview summary/finding shape.

## Pass criteria

- The hosted runtime still works with `OPENREVIEW_PROVIDER=openrouter`.
- The CLI works with `OPENREVIEW_PROVIDER=openai-compatible`.
- Diagnostics show the selected provider and model in inspection/CLI output.
- The review contract and publication behavior stay the same across provider switches.
- No raw API keys or provider secrets appear in rendered outputs or local inspection surfaces.
