# OpenReview

> Production-grade AI code review — unified pipeline, self-reflection, tree-sitter context, and persistent memory.

![CI](https://github.com/hxrshxz/OpenReview/actions/workflows/ci.yml/badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/openrev.svg)](https://www.npmjs.com/package/openrev)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-green?style=flat-square)](https://nodejs.org)
[![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178c6?style=flat-square)](https://www.typescriptlang.org)

---

**Is this for you?**

| Scenario | Fit |
|---|---|
| Automated, structured LLM review on every PR | ✅ |
| Local CLI review with no GitHub App | ✅ |
| 11 LLM providers including local/offline | ✅ |
| Self-improving — learns from feedback over time | ✅ |
| Human-in-the-loop review workflow | ❌ (wrong tool) |

---

## How it works

```
  ┌─────────────────────────────┐     ┌─────────────────────────────┐
  │      GitHub App Path        │     │         CLI Path             │
  │                             │     │                              │
  │  GitHub Webhook             │     │  openrev review --staged     │
  │   pull_request.opened       │     │  openrev review --committed  │
  │   issue_comment (/openrev)  │     │  openrev review --all        │
  │         │                   │     │         │                    │
  │  Fastify Server             │     │  git-diff.ts                 │
  │   HMAC-SHA256 verify        │     │  local-review-request.ts     │
  │   delivery dedup            │     │         │                    │
  │         │                   │     │         │                    │
  │  review-runner.ts           │     │         │                    │
  │   dedup by repo+PR+sha      │     │         │                    │
  │   build ReviewRequest       │     │         │                    │
  │    ├─ diff + file list      │     │         │                    │
  │    ├─ .openreview.yml       │     │         │                    │
  │    ├─ repo memory (BM25)    │     │         │                    │
  │    └─ gotchas + rules       │     │         │                    │
  └──────────────┬──────────────┘     └─────────┬────────────────────┘
                 │                              │
                 └──────────────┬───────────────┘
                                │
                                ▼
  ╔═══════════════════════════════════════════════════════════════════╗
  ║               Unified Review Pipeline                             ║
  ║               src/review/review-pipeline.ts                       ║
  ║                                                                   ║
  ║  Stage 1  filterFiles        35 exclusion patterns               ║
  ║           (lock files, images, generated code, fonts...)          ║
  ║                │                                                  ║
  ║  Stage 2  preprocessDiff     char cap + LLM-friendly format       ║
  ║           ---new_hunk--- / ---old_hunk--- with line numbers       ║
  ║                │                                                  ║
  ║  Stage 3  enrichContext      tree-sitter function expansion        ║
  ║           expand diff hunks to enclosing function boundaries       ║
  ║           (3× cap per LAURA framework; graceful fallback)          ║
  ║                │                                                  ║
  ║                ├────────────────────────────────┐                 ║
  ║                │ [parallel]                     │                 ║
  ║  Stage 4  reviewEngine       Stage 6  scanners                   ║
  ║           instruction-sandwich prompt           │                 ║
  ║           TypeScript schema-in-prompt           ├─ secret-scanner ║
  ║           → LLM call → parse → normalize        └─ dep-scanner   ║
  ║                │               (OSV advisories) │                 ║
  ║                └────────────────────────────────┘                 ║
  ║                │                                                  ║
  ║  Stage 5  selfReflect        second LLM pass scores 0–10          ║
  ║           drop findings below threshold (default 5)               ║
  ║           (optional; enabled when reflection LLM configured)      ║
  ║                │                                                  ║
  ║  Stage 7  mergeFindings      dedup scanner vs LLM findings         ║
  ║           sort by severity (critical → nit)                       ║
  ║                │                                                  ║
  ║  Stage 8  qualityFilter      severity-weighted confidence gate     ║
  ║           score = confidence_weight × severity_weight ≥ 0.3       ║
  ║           noise pattern blocklist (9 patterns)                    ║
  ║           hard cap: max 7 findings                                ║
  ║                │                                                  ║
  ║  Stage 9  fingerprint        SHA-256(path+severity+title)[0:16]   ║
  ║           stable across line number changes + force pushes        ║
  ║                                                                   ║
  ╚═══════════════════════════════════════════════════════════════════╝
                                │
              ┌─────────────────┴──────────────────┐
              │                                    │
              ▼ (GitHub App)                        ▼ (CLI)
  ┌───────────────────────────┐       ┌────────────────────────────┐
  │   GitHub Publisher        │       │   Terminal Renderer        │
  │                           │       │                            │
  │   Check Run: in_progress  │       │   text  → color table      │
  │        ↓                  │       │   json  → raw JSON stdout  │
  │   Inline PR comments      │       │   agent → machine-readable │
  │   (file + line)           │       │                            │
  │        ↓                  │       │   exit 0  (clean)          │
  │   Sticky summary comment  │       │   exit 1  (findings above  │
  │   <!-- openreview:summary │       │           --fail-on sev.)  │
  │   <!-- openreview:meta    │       └────────────────────────────┘
  │     sha=...               │
  │     fingerprints=[...]    │
  │        ↓                  │
  │   Check Run: conclusion   │
  └───────────────────────────┘
```

---

## Memory and learning

```
  ┌──────────────────────────────────────────────────────────────────┐
  │                   SQLite (persistent, per-repo)                   │
  │                                                                   │
  │  review_memory                                                    │
  │   README, package.json, tsconfig, docs/*.md excerpts             │
  │   → BM25-ranked retrieval at review time                         │
  │   → top-3 sources injected as "Repo Memory" in prompt            │
  │                                                                   │
  │  repo_gotchas (learned from feedback)                             │
  │   SUPPRESS  — known false positive patterns                       │
  │   CAUTION   — areas needing extra care                            │
  │   CONVENTION — team-specific style rules                          │
  │   confidence: 0.0–1.0  decay: 0.95^weeks  min: 0.3               │
  │   → injected as [IGNORE] / [ENFORCE] directives in prompt        │
  │   → post-review: SUPPRESS findings dropped if confidence > 0.7   │
  │                                                                   │
  │  .openreview/rules.md  (per-repo, committed to source)            │
  │   team-defined rules injected verbatim into system prompt         │
  │   (capped at 2000 chars)                                          │
  │                                                                   │
  │  review_runs + review_feedback + review_publications              │
  │   full lifecycle tracking: collecting→queued→reviewed             │
  │   accepted / dismissed / false_positive signals                   │
  └──────────────────────────────────────────────────────────────────┘
```

---

## Quickstart

### Option A: Local CLI (no GitHub App needed)

```bash
git clone https://github.com/hxrshxz/OpenReview
cd OpenReview && npm install

# Review staged changes
OPENREVIEW_PROVIDER=openrouter \
OPENROUTER_API_KEY=sk-or-... \
OPENROUTER_MODEL=anthropic/claude-3.5-sonnet \
npm run openrev -- review --staged

# Review committed changes relative to main
npm run openrev -- review --committed --base main

# Output as JSON
npm run openrev -- review --all --base origin/main --format json
```

No webhook, no app, no infra.

---

### Option B: GitHub App (automated reviews on every PR)

**Step 1 — Create the GitHub App (one-time)**

1. Go to https://github.com/settings/apps/new
2. Set **Webhook URL** → `https://your-host/webhooks/github`
3. Permissions: Pull requests (R/W), Checks (R/W), Issues (R/W), Metadata (R)
4. Events: `pull_request`, `issue_comment`
5. Generate and download the private key

**Step 2 — Configure**

```bash
cp .env.example .env
```

```env
GITHUB_APP_ID=123456
GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n..."
GITHUB_WEBHOOK_SECRET=your-secret
DATABASE_PATH=./data/openreview.db

# Pick one LLM provider:
OPENREVIEW_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-...
OPENROUTER_MODEL=anthropic/claude-3.5-sonnet
```

**Step 3 — Run**

```bash
docker compose up          # recommended
# or
npm run dev                # local dev, hot reload
```

**Step 4 — Install the app on your repos**

The next PR triggers a review automatically.

> For local dev: use [smee.io](https://smee.io) or [ngrok](https://ngrok.com) to tunnel `localhost:3000`.

---

## Per-repo config

Add `.openreview.yml` to your repo root:

```yaml
instructions: "Focus on security and correctness. Ignore style."
paths:
  include:
    - "src/**"
    - "lib/**"
  exclude:
    - "**/*.test.ts"
    - "dist/**"
limits:
  maxFiles: 20
  maxDiffLines: 500
security:
  mode: security    # heightened security scan mode
triggers:
  automatic: true   # auto-review new PRs
  commands: true    # /openreview slash commands enabled
```

Read live at review time — no restart needed. See [docs/CONFIGURATION.md](docs/CONFIGURATION.md) for full reference.

---

## Team rules

Add `.openreview/rules.md` to your repo root to define team conventions the reviewer must follow:

```markdown
# Review Rules

- All async functions must have error handling.
- Never commit hardcoded credentials.
- SQL queries must use parameterized statements.
```

The rules are injected into the system prompt verbatim (truncated at 2000 chars).

---

## Slash commands

Post a comment on any PR:

```
/openreview rerun                      — re-run full review on latest commit
/openreview review path src/auth/**    — review only files matching glob
```

---

## LLM Providers

| Provider | `OPENREVIEW_PROVIDER` | Required env vars |
|---|---|---|
| OpenRouter | `openrouter` | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` |
| OpenAI | `openai` | `OPENAI_API_KEY`, `OPENAI_MODEL` |
| Gemini | `gemini` | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| Ollama | `ollama` | `OLLAMA_MODEL` |
| LM Studio | `lm-studio` | `LM_STUDIO_MODEL` |
| llama.cpp | `llamacpp` | `LLAMACPP_MODEL` |
| AWS Bedrock | `bedrock` | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `BEDROCK_MODEL` |
| Vertex AI | `vertex` | `VERTEX_PROJECT`, `VERTEX_MODEL` |
| GitHub Copilot | `copilot` | `GITHUB_TOKEN` |
| OpenAI-compatible | `openai-compatible` | `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL` |

See [docs/PROVIDERS.md](docs/PROVIDERS.md) for setup details and model recommendations.

---

## Local CLI reference

```
openrev review [options]

Diff targets (pick one):
  --staged          Staged changes (git diff --cached)
  --worktree        Unstaged tracked changes (git diff)
  --committed       Committed changes relative to --base
  --all             All tracked changes relative to --base

Options:
  --base <ref>      Base ref for --committed / --all  [default: HEAD]
  --format <mode>   text | json | agent               [default: text]
  --severity <s>    Min severity: critical|high|medium|low|nit
  --fail-on <s>     Exit 1 when findings at or above severity
  --quiet, -q       Suppress non-essential output
  --verbose         Show provider, model, file count, token estimate
  --no-color        Disable ANSI color

Other commands:
  openrev serve                    Start the GitHub App server
  openrev inspect config           Dump resolved configuration
  openrev inspect memory --cwd .   Show loaded repo memory context
  openrev inspect runs             List recent review runs
  openrev completion <shell>       Shell completion (bash/zsh/fish)
```

---

## Admin & observability

| Endpoint | Description |
|---|---|
| `GET /admin` | Dashboard — recent reviews, repo list |
| `GET /healthz` | Liveness probe |
| `GET /readyz` | Readiness probe (checks DB connection) |
| `GET /configz` | Resolved config dump (secrets redacted) |

Structured JSON logs via `observability/logger.ts` (level configurable via `LOG_LEVEL`).

---

## Running tests

```bash
npm test                   # full suite (47 test files, 363 tests)
npm run test:watch         # watch mode
npm run typecheck          # type check only (no emit)
```

---

## Deployment

### Docker Compose (recommended)

```bash
docker compose up -d
docker compose logs -f
```

Mounts `./data` for SQLite persistence. Put Caddy or nginx in front for TLS.

### Manual

```bash
npm run build
npm start
```

Requires Node >= 20, a writable `DATABASE_PATH`, and a public HTTPS URL for webhooks.

---

## Known limits

- **No streaming** — responses are awaited in full. Large diffs on slow models hold the Check Run open longer.
- **Rate limits** — one LLM call per PR review. High-traffic repos on free-tier providers will hit limits.
- **Local model quality** — `openai-compatible` works with local models but quality degrades below GPT-4 class.
- **No monorepo per-package config** — path filtering via `.openreview.yml` works, but no per-package inheritance.
- **Force-push dedup** — reviews are deduplicated by `(repo, PR, headSHA)`. Force-pushing to the same SHA does not re-trigger.

---

## Privacy

- Git diffs are sent to your configured LLM provider and nowhere else.
- For fully offline use: Ollama, LM Studio, or llama.cpp.
- No telemetry, no analytics.
- See [PRIVACY.md](PRIVACY.md) for full details.

---

## Contributing

- [CONTRIBUTING.md](CONTRIBUTING.md) — dev setup and workflow
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community standards
- [SECURITY.md](SECURITY.md) — reporting vulnerabilities

```bash
git clone https://github.com/hxrshxz/OpenReview
npm install && npm run dev
npm test     # must pass before submitting PR
```

---

## Further reading

| Doc | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Full system diagram, module map, storage schema, design decisions |
| [docs/PIPELINE.md](docs/PIPELINE.md) | Stage-by-stage pipeline walkthrough with thresholds and algorithms |
| [docs/PROVIDERS.md](docs/PROVIDERS.md) | LLM provider setup, model recommendations, local providers |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | All env vars and `.openreview.yml` fields |

---

## License

MIT — see [LICENSE](LICENSE).
