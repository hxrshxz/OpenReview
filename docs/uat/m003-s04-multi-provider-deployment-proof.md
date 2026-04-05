# M003/S04 UAT — Final multi-provider deployment proof

## Goal

Prove the fully assembled M003 system from the supported compose-based self-host path:

- OpenReview can boot fresh deployments under multiple provider profiles
- the hosted webhook flow works through each provider profile
- the local CLI works through each provider profile
- `/healthz`, `/readyz`, `/configz`, `openreview inspect config`, and `openreview inspect runs` remain truthful and redacted throughout

## Local preflight

1. Start Docker if it is not already running.
2. `npm run typecheck`
3. `npm test -- tests/integration/m003-s04-multi-provider-deployment-proof.test.ts`
4. `npm run verify:m003-s04`
5. `npm run verify:m003`

## Manual multi-provider proof

1. Copy `.env.example` to `.env`.
2. Choose one provider profile at a time and set only the active profile in `.env`:
   - OpenRouter:
     - `OPENREVIEW_PROVIDER=openrouter`
     - `OPENROUTER_BASE_URL=https://openrouter.ai/api/v1/chat/completions`
     - `OPENROUTER_API_KEY=<real key>`
     - `OPENROUTER_MODEL=<chosen model>`
   - OpenAI-compatible:
     - `OPENREVIEW_PROVIDER=openai-compatible`
     - `OPENAI_COMPAT_BASE_URL=<provider base URL>`
     - `OPENAI_COMPAT_API_KEY=<real key>`
     - `OPENAI_COMPAT_MODEL=<chosen model>`
     - `OPENAI_COMPAT_PROVIDER_NAME=<label to render in diagnostics>`
   - Anthropic:
     - `OPENREVIEW_PROVIDER=anthropic`
     - `ANTHROPIC_BASE_URL=https://api.anthropic.com`
     - `ANTHROPIC_API_KEY=<real key>`
     - `ANTHROPIC_MODEL=<chosen Claude model>`
3. For each profile:
   - `docker compose up --build`
   - `curl http://localhost:3000/healthz`
   - `curl http://localhost:3000/readyz`
   - `curl http://localhost:3000/configz`
   - `docker compose exec -T openreview node dist/src/cli/index.js inspect config`
   - `docker compose exec -T openreview node dist/src/cli/index.js inspect runs`
4. Deliver a real or sandbox signed webhook and confirm:
   - one run is persisted in `inspect-runs`
   - GitHub-visible summary/check output renders normally
   - diagnostics show the selected provider/model
5. In a local repo with staged changes, run:
   - `npm run openreview -- review --staged --cwd <repo>`
6. Confirm the CLI output uses the same OpenReview contract and shows the selected provider diagnostics.
7. Repeat for the next provider profile.

## Pass criteria

- Fresh compose-backed deployments can run the hosted review loop under OpenRouter, one OpenAI-compatible path, and Anthropic.
- The local CLI works under the same three provider profiles.
- `/configz`, `openreview inspect config`, and `openreview inspect runs` remain truthful and redacted across every profile.
- GitHub publication behavior remains stable and provider-agnostic.
- No provider API keys, GitHub private keys, or inactive-provider credentials appear in any inspection or output surface.
