# OpenReview

> AI-powered PR reviews — posted as GitHub Check Runs and sticky comments — with zero friction.

[![CI](https://img.shields.io/github/actions/workflow/status/your-org/openreview/ci.yml?label=CI&style=flat-square)](https://github.com/your-org/openreview/actions)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-green?style=flat-square)](https://nodejs.org)
[![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178c6?style=flat-square)](https://www.typescriptlang.org)

---

**Is this for you?**

| Scenario | Fit |
|---|---|
| Want automated, structured LLM review on every PR | ✅ |
| Need to plug in OpenRouter / Anthropic / any OpenAI-compatible API | ✅ |
| Want to run reviews locally with no GitHub App | ✅ |
| Need per-repo config and path filtering | ✅ |
| Need a human-in-the-loop review workflow | ❌ (wrong tool) |

---

## What it does

OpenReview installs as a GitHub App. When a PR is opened (or re-synced), it:

1. Fetches the diff, filters by your `.openreview.yml` rules
2. Injects repo context (`README.md`, `package.json`, `tsconfig.json`, `docs/architecture.md`) into the LLM prompt
3. Posts structured findings as **inline PR comments** + a **sticky summary comment**
4. Creates a **GitHub Check Run** with pass/fail status

```
┌─ GitHub Webhook ─────────────────────────────────────────────┐
│  pull_request (opened / synchronize / ready_for_review)      │
└──────────────────────┬───────────────────────────────────────┘
                       │
                  Fastify Server
                       │
          ┌────────────▼────────────┐
          │   Diff + Repo Context   │
          │   Path filter applied   │
          └────────────┬────────────┘
                       │
            LLM Provider (your choice)
                       │
          ┌────────────▼────────────┐
          │  Structured Findings    │
          │  severity / file / line │
          └──┬──────────────────────┘
             │              │
     Inline PR          Check Run +
     Comments           Summary Comment
```

---

## Quickstart — 3 minutes to first review

### Option A: Local CLI (no GitHub App)

```bash
git clone https://github.com/your-org/openreview
cd openreview && npm install

# Review your staged changes
OPENREVIEW_PROVIDER=openrouter \
OPENROUTER_API_KEY=sk-... \
OPENROUTER_MODEL=anthropic/claude-3.5-sonnet \
npm run openreview -- review --staged

# Or review committed changes relative to main
npm run openreview -- review --committed --base main

# Or review committed plus tracked uncommitted changes relative to origin/main as JSON
npm run openreview -- review --all --base origin/main --format json
```

That's it. No webhook, no app, no infra.

---

### Option B: GitHub App (full automation)

**Step 1 — Create the GitHub App (one-time)**

1. Go to https://github.com/settings/apps/new
2. Set **Webhook URL** → `https://your-host/webhooks/github`
3. Set permissions:

   | Permission | Level |
   |---|---|
   | Pull requests | Read & Write |
   | Checks | Read & Write |
   | Issues | Read & Write |
   | Metadata | Read |

4. Subscribe to events: `pull_request`, `issue_comment`
5. Generate and download the **private key**

**Step 2 — Configure**

```bash
npm install && cp .env.example .env
```

Edit `.env`:

```env
# GitHub App
GITHUB_APP_ID=123456
GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n..."
GITHUB_WEBHOOK_SECRET=your-secret

# Storage
DATABASE_PATH=./data/openreview.db

# LLM — pick one provider block:

# OpenRouter
OPENREVIEW_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-...
OPENROUTER_MODEL=anthropic/claude-3.5-sonnet

# Anthropic
# OPENREVIEW_PROVIDER=anthropic
# ANTHROPIC_API_KEY=sk-ant-...
# ANTHROPIC_MODEL=claude-3-5-sonnet-20241022

# OpenAI-compatible (Ollama, Together, Azure, etc.)
# OPENREVIEW_PROVIDER=openai-compatible
# OPENAI_COMPATIBLE_BASE_URL=http://localhost:11434/v1
# OPENAI_COMPATIBLE_API_KEY=ollama
# OPENAI_COMPATIBLE_MODEL=llama3
```

**Step 3 — Run**

```bash
docker compose up          # recommended (includes SQLite persistence)
# or
npm run dev                # local dev with hot reload
```

**Step 4 — Install the app**

Install your GitHub App on the target repos. The next PR opened triggers a review automatically.

> **Local dev webhook:** GitHub requires a public HTTPS URL. Use [smee.io](https://smee.io) or [ngrok](https://ngrok.com) to tunnel `localhost:3000` during development.

---

## Per-repo config

Add `.openreview.yml` to your repo root:

```yaml
# Optional — all fields have defaults
instructions: "Focus on security vulnerabilities and performance regressions."
paths:
  include:
    - "src/**"
    - "lib/**"
  exclude:
    - "**/*.test.ts"
    - "**/*.spec.ts"
    - "dist/**"
limits:
  maxFiles: 20          # default: 30
  maxDiffLines: 500     # default: 1000
```

The file is read from the repo at review time — no server restart needed.

---

## Slash commands

Post a comment on any PR to trigger:

```
/openreview rerun                      # re-run full review on latest commit
/openreview review path src/auth/**    # review only files matching glob
```

---

## LLM Providers

| Provider | `OPENREVIEW_PROVIDER` | Required env vars |
|---|---|---|
| OpenRouter | `openrouter` | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` |
| OpenAI-compatible | `openai-compatible` | `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY`, `OPENAI_COMPATIBLE_MODEL` |

Any OpenAI-compatible endpoint works: Ollama, Together AI, Groq, Azure OpenAI, LM Studio.

---

## Admin & observability

| Endpoint | Description |
|---|---|
| `GET /admin` | Dashboard — recent reviews, repo list |
| `GET /healthz` | Liveness probe |
| `GET /readyz` | Readiness probe (checks DB) |
| `GET /configz` | Resolved config dump (redacts secrets) |

---

## Tests

```bash
npm test                # full suite (Vitest)
npm run test:s01        # scenario 01
npm run verify:m002     # milestone 002 verification
npm run verify:m003     # milestone 003 verification
npm run verify:m004     # milestone 004 verification
```

---

## Local CLI reference

```bash
npm run openreview -- review [options]

npm run openreview -- serve
npm run openreview -- inspect config
npm run openreview -- inspect memory --cwd <repo> --target worktree
npm run openreview -- inspect runs

Options:
  --staged          Review staged changes (git diff --cached)
  --worktree        Review unstaged tracked changes (git diff)
  --committed       Review committed changes relative to --base <ref>
  --all             Review all tracked changes relative to --base <ref>
  --base <ref>      Base ref for --committed or --all
  --format <mode>   Output mode: text, json, or agent

Examples:
  npm run openreview -- review --staged
  npm run openreview -- review --committed --base main
  npm run openreview -- review --all --base origin/main --format json
  npm run openreview -- review --worktree --format agent
```

Output is printed to stdout. No GitHub credentials required.

---

## Architecture

<details>
<summary>Component overview (click to expand)</summary>

```
openreview/
├── src/
│   ├── cli/              # Command CLI entrypoint + git diff helpers
│   ├── config/           # Env + repo config loading (Zod schemas)
│   ├── github/           # GitHub App integration
│   │   ├── webhook-handler.ts   # Incoming event handler + signature verification
│   │   ├── publisher.ts         # Check runs, inline comments, sticky summary
│   │   └── command-handler.ts   # /openreview command parser
│   ├── http/             # Fastify server + admin dashboard routes
│   ├── jobs/             # Review runner orchestration
│   ├── observability/    # Structured logger
│   ├── review/           # Core AI review logic
│   │   ├── review-engine.ts        # Validates, prompts, normalises
│   │   ├── prompt.ts               # Prompt construction
│   │   ├── review-memory.ts        # Repo context loader
│   │   ├── openrouter-provider.ts
│   │   ├── anthropic-provider.ts
│   │   └── openai-compatible-provider.ts
│   └── storage/          # SQLite store (deduplication, job records)
├── tests/                # Unit + integration tests (Vitest)
├── docs/uat/             # 15 UAT scenario documents
├── Dockerfile            # Multi-stage build
├── docker-compose.yml
└── .env.example
```

</details>

<details>
<summary>Review pipeline sequence (click to expand)</summary>

```
Webhook → verify HMAC-SHA256 signature
       → deduplicate delivery ID (SQLite)
       → create Check Run (status: in_progress)
       → fetch diff from GitHub API
       → apply include/exclude from .openreview.yml
       → inject repo context (README, package.json, tsconfig, docs/architecture.md)
       → call LLM provider
       → parse structured findings (outcome / summary / findings[])
       → post inline PR comments (file + line)
       → upsert sticky summary comment
       → update Check Run (conclusion: success | neutral | failure)
```

</details>

---

## Deployment

### Docker Compose (recommended)

```bash
docker compose up -d
docker compose logs -f   # follow logs
```

Mounts `./data` for SQLite persistence. Add a reverse proxy (Caddy/nginx) for TLS in production.

### Manual

```bash
npm run build
npm start
```

Requires Node.js >= 20, a writable path for `DATABASE_PATH`, and a public HTTPS URL for webhooks.

---

## Catch / Known limits

- **No streaming** — LLM responses are awaited in full before posting. Large diffs on slow models will hold the Check Run open longer.
- **Rate limits** — Each PR review is one LLM call. High-traffic repos on free-tier providers will hit rate limits.
- **Private LLMs** — `openai-compatible` works with local models (Ollama) but quality degrades significantly below GPT-4 class.
- **No per-package config** — Path filtering via `.openreview.yml` works, but there's no per-package config inheritance in monorepos.
- **No re-review on force-push to same SHA** — Only `synchronize` events (new commits) trigger reviews.

---

## Contributing

```bash
git clone https://github.com/your-org/openreview
npm install
npm run dev      # starts server with hot reload
npm test         # run test suite before submitting PR
```

PRs welcome. Check [open issues](https://github.com/your-org/openreview/issues) for good first tasks.

---

## License

MIT — see [LICENSE](LICENSE).
