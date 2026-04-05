# M003/S02 UAT — Anthropic native provider support

## Goal

Prove that OpenReview can run through Anthropic as its first native non-OpenAI-compatible provider while preserving the same GitHub and CLI review contract:

- the hosted runtime can execute through Anthropic
- the local CLI can execute through Anthropic
- Anthropic success, degraded, and failure paths remain canonical and inspectable
- no Anthropic secrets appear in logs, checks, comments, CLI output, or inspection state

## Local preflight

1. `npm run typecheck`
2. `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/review/anthropic-provider.test.ts tests/integration/m003-s02-anthropic-provider.test.ts`
3. `npm run verify:m003-s02`

## Manual Anthropic flow

1. Copy `.env.example` to `.env`.
2. Set:
   - `OPENREVIEW_PROVIDER=anthropic`
   - `ANTHROPIC_BASE_URL=https://api.anthropic.com`
   - `ANTHROPIC_API_KEY=<real key>`
   - `ANTHROPIC_MODEL=<chosen Claude model>`
   - optionally override `ANTHROPIC_VERSION` only if you intentionally need a different API version
3. Build and start the service:
   - `npm run build`
   - `npm run start`
4. Confirm health and state inspection still work:
   - `curl http://localhost:3000/healthz`
   - `npm run openreview -- inspect runs`
5. Deliver a real or sandbox signed webhook and confirm the resulting run shows `provider: anthropic` diagnostics in local inspection state and GitHub-visible output.
6. In a local git repo with staged changes, run:
   - `npm run openreview -- review --staged --cwd <repo>`
7. Confirm the CLI output still uses the same OpenReview summary/finding structure and shows Anthropic diagnostics.
8. If you force a bad model output or auth failure, confirm the result degrades/fails canonically instead of throwing opaque provider-native errors.

## Pass criteria

- The hosted runtime works with `OPENREVIEW_PROVIDER=anthropic`.
- The CLI works with `OPENREVIEW_PROVIDER=anthropic`.
- Success, degraded, and failure Anthropic runs remain inspectable through canonical diagnostics.
- GitHub publication behavior stays stable and provider-agnostic.
- No raw `ANTHROPIC_API_KEY` values appear in rendered outputs or local inspection surfaces.
