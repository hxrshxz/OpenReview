# Configuration Reference

All configuration options for OpenReview, covering environment variables (server and CLI) and the per-repo `.openreview.yml` file.

---

## Environment variables

### Core server variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | No | `development` | Runtime mode: `development`, `test`, or `production` |
| `LOG_LEVEL` | No | `info` | Pino log level: `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` |
| `PORT` | No | `3000` | HTTP server port |
| `DATABASE_PATH` | **Yes** | — | Path to SQLite database file (e.g. `./data/openreview.db`) |
| `GITHUB_APP_ID` | **Yes** | — | GitHub App ID (shown on the app settings page) |
| `GITHUB_APP_PRIVATE_KEY` | **Yes** | — | GitHub App private key PEM, newlines as `\n` |
| `GITHUB_WEBHOOK_SECRET` | **Yes** | — | Webhook secret set when creating the GitHub App |
| `GITHUB_API_BASE_URL` | No | `https://api.github.com` | Override for GitHub Enterprise Server |
| `ADMIN_TOKEN` | No | — | Bearer token to protect `/admin` and `/configz` endpoints |

The four server-only variables (`DATABASE_PATH`, `GITHUB_APP_*`, `GITHUB_WEBHOOK_SECRET`) are not required for the local CLI.

---

### Provider selection

```env
OPENREVIEW_PROVIDER=openrouter   # default
```

Valid values: `openrouter`, `anthropic`, `openai`, `openai-compatible`, `gemini`, `vertex`, `bedrock`, `copilot`, `ollama`, `lm-studio`, `llamacpp`

---

### Provider-specific variables

#### OpenRouter (default)

| Variable | Required | Default |
|---|---|---|
| `OPENROUTER_API_KEY` | Yes | — |
| `OPENROUTER_MODEL` | Yes | — |
| `OPENROUTER_BASE_URL` | No | `https://openrouter.ai/api/v1/chat/completions` |

#### Anthropic

| Variable | Required | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | — |
| `ANTHROPIC_MODEL` | Yes | — |
| `ANTHROPIC_BASE_URL` | Yes | `https://api.anthropic.com` |
| `ANTHROPIC_VERSION` | No | `2023-06-01` |

#### OpenAI

| Variable | Required | Default |
|---|---|---|
| `OPENAI_API_KEY` | Yes | — |
| `OPENAI_MODEL` | Yes | — |

#### Google Gemini

| Variable | Required | Default |
|---|---|---|
| `GEMINI_API_KEY` | Yes | — |
| `GEMINI_MODEL` | Yes | — |

#### Google Vertex AI

| Variable | Required | Default |
|---|---|---|
| `VERTEX_PROJECT` | Yes | — |
| `VERTEX_MODEL` | Yes | — |
| `VERTEX_REGION` | No | `us-central1` |
| `VERTEX_SERVICE_ACCOUNT_JSON` | No | — (uses ADC) |

#### AWS Bedrock

| Variable | Required | Default |
|---|---|---|
| `AWS_ACCESS_KEY_ID` | Yes | — |
| `AWS_SECRET_ACCESS_KEY` | Yes | — |
| `BEDROCK_MODEL` | Yes | — |
| `AWS_REGION` | No | `us-east-1` |

#### GitHub Copilot

| Variable | Required | Default |
|---|---|---|
| `GITHUB_TOKEN` | Yes | — |
| `COPILOT_MODEL` | No | `gpt-4o` |

#### OpenAI-compatible (generic)

| Variable | Required | Default |
|---|---|---|
| `OPENAI_COMPAT_BASE_URL` | Yes | — |
| `OPENAI_COMPAT_API_KEY` | Yes | — |
| `OPENAI_COMPAT_MODEL` | Yes | — |
| `OPENAI_COMPAT_PROVIDER_NAME` | No | `openai-compatible` |

#### Ollama (local)

| Variable | Required | Default |
|---|---|---|
| `OLLAMA_MODEL` | Yes | — |
| `OLLAMA_BASE_URL` | No | `http://localhost:11434/v1` |

#### LM Studio (local)

| Variable | Required | Default |
|---|---|---|
| `LM_STUDIO_MODEL` | Yes | — |
| `LM_STUDIO_BASE_URL` | No | `http://localhost:1234/v1` |

#### llama.cpp (local)

| Variable | Required | Default |
|---|---|---|
| `LLAMACPP_MODEL` | Yes | — |
| `LLAMACPP_BASE_URL` | No | `http://localhost:8080/v1` |

---

## Per-repo config: `.openreview.yml`

Place this file at the root of any repository where you've installed the GitHub App. It is read at review time — no server restart required.

All fields are optional. An empty or absent file uses defaults.

### Full example

```yaml
# Custom instructions appended to the review prompt
instructions: "Focus on correctness and security. Ignore style and formatting."

# Security review mode
security:
  mode: security     # 'standard' (default) or 'security' (OWASP/CWE guidance)

# File path filters (glob patterns)
paths:
  include:
    - "src/**"
    - "lib/**"
    - "packages/*/src/**"
  exclude:
    - "**/*.test.ts"
    - "**/*.spec.ts"
    - "dist/**"
    - "coverage/**"

# Review trigger controls
triggers:
  automatic: true    # review new PRs automatically (default: true)
  commands: true     # allow /openreview slash commands (default: true)

# Hard limits on review scope
limits:
  maxFiles: 20        # max number of files to include
  maxDiffLines: 500   # max diff lines to process
  maxComments: 10     # max inline comments to post
```

### Field reference

#### `instructions` (string)

Custom instructions injected into the review prompt. Use this to focus the reviewer on what matters for your project.

```yaml
instructions: "This is a payments service. Flag any code that could allow money to be debited without proper validation."
```

#### `security.mode` (string)

| Value | Behavior |
|---|---|
| `standard` (default) | General code review with light security awareness |
| `security` | Activates OWASP Top 10 2021 guidance, requires `owaspCategory` + `cweId` on security findings |

#### `paths.include` (string[])

Glob patterns for files to include. If this field is present, only matching files are reviewed. Supports `*` (single path segment) and `**` (any depth).

```yaml
paths:
  include:
    - "src/**"          # everything under src/
    - "scripts/*.ts"    # TypeScript files directly in scripts/
```

If `paths.include` is absent, all files are included (subject to the built-in 33-pattern exclusion list which always applies).

#### `paths.exclude` (string[])

Glob patterns for files to exclude. Applied after `paths.include`. Patterns follow the same glob syntax.

```yaml
paths:
  exclude:
    - "**/*.test.ts"
    - "**/__mocks__/**"
    - "generated/**"
```

Note: the 33 built-in exclusions (lock files, images, sourcemaps, etc.) apply regardless of this field.

#### `triggers.automatic` (boolean, default: `true`)

When `false`, the app will not automatically review PRs on `pull_request` events. Reviews can still be triggered with `/openreview rerun`.

#### `triggers.commands` (boolean, default: `true`)

When `false`, `/openreview` slash commands in PR comments are ignored.

#### `limits.maxFiles` (positive integer)

Maximum number of files to include in a single review. Files are selected by priority (entry points and critical paths first).

#### `limits.maxDiffLines` (positive integer)

Maximum number of diff lines to process. Diff is truncated at a hunk boundary if this limit is exceeded.

#### `limits.maxComments` (positive integer)

Maximum number of inline review comments to post to GitHub. Total findings may exceed this; the most severe findings are posted first.

---

## Team rules: `.openreview/rules.md`

Create a Markdown file at `.openreview/rules.md` in your repository to define team conventions the reviewer must follow. Unlike `.openreview.yml` instructions, this file is designed for longer, structured rule sets.

```markdown
# Team Review Rules

## Error handling
- All async functions must be wrapped in try/catch or return a Result type.
- Never swallow errors silently — always log or propagate.

## Database
- SQL queries must use parameterized statements. No string concatenation.
- All DB calls must be wrapped in a transaction if modifying multiple tables.

## Security
- Never log user PII (email, phone, SSN) at any log level.
- JWT secrets must come from environment variables, never from source code.
```

**Limits:** Injected verbatim into the system prompt; truncated at **2000 characters**.

---

## Admin endpoints

When the server is running:

| Endpoint | Auth required | Description |
|---|---|---|
| `GET /healthz` | No | Liveness probe — returns 200 if process is alive |
| `GET /readyz` | No | Readiness probe — checks SQLite connectivity |
| `GET /configz` | Optional (`ADMIN_TOKEN`) | Resolved config dump with secrets redacted |
| `GET /admin` | Optional (`ADMIN_TOKEN`) | Web dashboard — recent reviews, repo list |

Set `ADMIN_TOKEN` to require `Authorization: Bearer <token>` on `/configz` and `/admin`.

---

## CLI flags

```
openrev review [options]

Diff source (pick one):
  --staged          git diff --cached (staged changes)
  --worktree        git diff (unstaged tracked changes)
  --committed       committed changes relative to --base
  --all             all tracked changes relative to --base

Options:
  --base <ref>      Base git ref for --committed / --all  [default: HEAD]
  --format <mode>   Output format: text | json | agent    [default: text]
  --severity <s>    Min severity floor: critical|high|medium|low|nit
  --fail-on <s>     Exit code 1 when any finding meets or exceeds severity
  --quiet, -q       Suppress spinners and non-essential output
  --verbose         Show provider, model, file count, and token estimate
  --no-color        Disable ANSI color output

Other commands:
  openrev serve                    Start the GitHub App server
  openrev inspect config           Print resolved configuration
  openrev inspect memory --cwd .   Show repo memory context for current dir
  openrev inspect runs             List recent review runs from DB
  openrev completion bash|zsh|fish Shell completion script
```
