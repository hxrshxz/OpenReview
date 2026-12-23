# OpenReview

**AI code review that shows up where developers work: on the pull request.**

OpenReview reads a PR diff, checks it for correctness and security issues, then publishes a readable summary and file-specific findings on GitHub. The same review engine also runs locally from the CLI.

[![CI](https://github.com/hxrshxz/OpenReview/actions/workflows/ci.yml/badge.svg)](https://github.com/hxrshxz/OpenReview/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/openrev.svg)](https://www.npmjs.com/package/openrev)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-green?style=flat-square)](https://nodejs.org)

## See it working

This is OpenReview's analysis on a [real payment processor pull request (#7)](https://github.com/hxrshxz/OpenReview/pull/7). It identifies three concrete risks, gives their severity and file locations, and explains why they matter. **Click any screenshot to view it at full size.**

<a href="docs/assets/openreview-payment-analysis.png"><img src="docs/assets/openreview-payment-analysis.png" alt="OpenReview analysis posted on payment processor PR #7, with summary, risk assessment, and three findings" width="100%"></a>

**What the review catches:** an idempotency check that disappears after a restart, a webhook signature format assumption, and missing handling for network failures. The screenshot shows the actual comment published on the PR.

### From pull request to review

1. Open a PR. GitHub sends the event to the OpenReview app.
2. OpenReview reads the diff, project rules, and relevant repository context.
3. The review pipeline combines model feedback with security scans, filters noise, and assigns severity.
4. OpenReview publishes a PR summary, file-specific comments, and a Check Run.

<details>
<summary><strong>See the PR list and a full OpenReview review thread</strong></summary>

<p><a href="docs/assets/pr-list.png"><img src="docs/assets/pr-list.png" alt="OpenReview repository pull requests, including the payment processor and authentication demos" width="100%"></a></p>

The [rate limiter PR (#3)](https://github.com/hxrshxz/OpenReview/pull/3) shows OpenReview's inline comments and full review thread:

<p><a href="docs/assets/pr-review-full.png"><img src="docs/assets/pr-review-full.png" alt="Full GitHub PR thread showing OpenReview inline comments and summary" width="100%"></a></p>

</details>

### How it looks beside other reviewers

The same payment processor PR also received independent reviews from GitHub Copilot and Gemini Code Assist. These are **other reviewers' comments**, included to show the surrounding GitHub review experience—not OpenReview output. Gemini labels two of its inline comments **High Priority**; OpenReview reports its own findings with severity, file, and line in the analysis above.

<details>
<summary><strong>View Copilot's PR overview</strong></summary>

<a href="docs/assets/copilot-payment-overview.png"><img src="docs/assets/copilot-payment-overview.png" alt="GitHub Copilot overview on the payment processor PR" width="100%"></a>

</details>

**Gemini Code Assist's High Priority comments on the same PR:**

<a href="docs/assets/gemini-payment-inline.png"><img src="docs/assets/gemini-payment-inline.png" alt="Gemini Code Assist High Priority inline comments on the payment processor PR" width="100%"></a>

## What OpenReview does

- **Reviews GitHub PRs automatically:** responds to PR events, posts inline comments, a persistent summary, and a Check Run.
- **Runs locally:** review staged, working-tree, or committed changes without installing a GitHub App.
- **Finds more than model-generated issues:** combines LLM review with secret and dependency scanning, then deduplicates and filters findings.
- **Uses repository context:** reads project instructions, repo rules, and stored memory to make feedback more relevant.
- **Supports your model choice:** OpenRouter, Anthropic, OpenAI, Gemini, Ollama, and other providers. See [provider setup](docs/PROVIDERS.md).

The [pipeline walkthrough](docs/PIPELINE.md) explains each review stage; [architecture](docs/ARCHITECTURE.md) covers the GitHub App, CLI, SQLite storage, and publication flow.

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
npm test                   # full test suite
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
