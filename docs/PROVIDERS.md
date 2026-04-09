# LLM Providers

OpenReview supports 11 LLM providers. Select one by setting `OPENREVIEW_PROVIDER` in your environment. The default is `openrouter`.

---

## Quick reference

| `OPENREVIEW_PROVIDER` | Type | Required env vars | Local? |
|---|---|---|---|
| `openrouter` (default) | Cloud | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | No |
| `anthropic` | Cloud | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | No |
| `openai` | Cloud | `OPENAI_API_KEY`, `OPENAI_MODEL` | No |
| `gemini` | Cloud | `GEMINI_API_KEY`, `GEMINI_MODEL` | No |
| `vertex` | Cloud | `VERTEX_PROJECT`, `VERTEX_MODEL` | No |
| `bedrock` | Cloud | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `BEDROCK_MODEL` | No |
| `copilot` | Cloud | `GITHUB_TOKEN` | No |
| `openai-compatible` | Cloud/Local | `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL` | Both |
| `ollama` | Local | `OLLAMA_MODEL` | Yes |
| `lm-studio` | Local | `LM_STUDIO_MODEL` | Yes |
| `llamacpp` | Local | `LLAMACPP_MODEL` | Yes |

All providers: temperature fixed at 0, timeout 360s, up to 2 retries with exponential backoff.

---

## OpenRouter (default)

A meta-provider that routes to any model through a single API. Best starting point — one key, access to Claude, GPT-4, Llama, Mistral, and more.

```env
OPENREVIEW_PROVIDER=openrouter
OPENROUTER_API_KEY=sk-or-...
OPENROUTER_MODEL=anthropic/claude-3-5-sonnet
```

| Env var | Required | Default |
|---|---|---|
| `OPENROUTER_API_KEY` | Yes | — |
| `OPENROUTER_MODEL` | Yes | — |
| `OPENROUTER_BASE_URL` | No | `https://openrouter.ai/api/v1/chat/completions` |

**Recommended models:**

| Model | Notes |
|---|---|
| `anthropic/claude-3-5-sonnet` | Best overall quality |
| `anthropic/claude-3-haiku` | Faster, lower cost |
| `openai/gpt-4o` | Strong alternative |
| `google/gemini-flash-1.5` | Fast and cheap |

---

## Anthropic (direct)

Uses the Anthropic Messages API natively (not OpenAI-compatible). `max_tokens` fixed at 8192.

```env
OPENREVIEW_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-3-5-sonnet-20241022
```

| Env var | Required | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | — |
| `ANTHROPIC_MODEL` | Yes | — |
| `ANTHROPIC_BASE_URL` | Yes (schema) | `https://api.anthropic.com` |
| `ANTHROPIC_VERSION` | No | `2023-06-01` |

**Recommended models:** `claude-3-5-sonnet-20241022`, `claude-3-5-haiku-20241022`

---

## OpenAI (direct)

```env
OPENREVIEW_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o
```

| Env var | Required | Default |
|---|---|---|
| `OPENAI_API_KEY` | Yes | — |
| `OPENAI_MODEL` | Yes | — |

Internally implemented as an alias to the `openai-compatible` provider with the OpenAI base URL hardcoded (`https://api.openai.com/v1`).

**Recommended models:** `gpt-4o`, `gpt-4.1`, `o3-mini`

---

## Google Gemini (direct)

```env
OPENREVIEW_PROVIDER=gemini
GEMINI_API_KEY=AIza...
GEMINI_MODEL=gemini-2.0-flash
```

| Env var | Required | Default |
|---|---|---|
| `GEMINI_API_KEY` | Yes | — |
| `GEMINI_MODEL` | Yes | — |

All safety filters set to `BLOCK_NONE`. Requests `application/json` MIME type for structured output. Token usage tracked via `usageMetadata`.

**Recommended models:** `gemini-2.0-flash`, `gemini-1.5-pro`

---

## Google Vertex AI

```env
OPENREVIEW_PROVIDER=vertex
VERTEX_PROJECT=my-gcp-project
VERTEX_MODEL=gemini-2.0-flash-001
```

| Env var | Required | Default |
|---|---|---|
| `VERTEX_PROJECT` | Yes | — |
| `VERTEX_MODEL` | Yes | — |
| `VERTEX_REGION` | No | `us-central1` |
| `VERTEX_SERVICE_ACCOUNT_JSON` | No | — (falls back to ADC) |

Uses `google-auth-library` to obtain a Bearer token at runtime before each call. If `VERTEX_SERVICE_ACCOUNT_JSON` is absent, falls back to Application Default Credentials (e.g. `GOOGLE_APPLICATION_CREDENTIALS` or Workload Identity on GKE).

**Recommended models:** `gemini-2.0-flash-001`, `gemini-1.5-pro-001`

---

## AWS Bedrock

```env
OPENREVIEW_PROVIDER=bedrock
AWS_ACCESS_KEY_ID=AKIA...
AWS_SECRET_ACCESS_KEY=...
BEDROCK_MODEL=anthropic.claude-3-5-sonnet-20241022-v2:0
```

| Env var | Required | Default |
|---|---|---|
| `AWS_ACCESS_KEY_ID` | Yes | — |
| `AWS_SECRET_ACCESS_KEY` | Yes | — |
| `BEDROCK_MODEL` | Yes | — |
| `AWS_REGION` | No | `us-east-1` |

Uses `@aws-sdk/client-bedrock-runtime` (the only provider using an SDK rather than raw fetch). Request format is Anthropic Messages API with `anthropic_version: 'bedrock-2023-05-31'`. `max_tokens` fixed at 8192.

**Recommended models:** `anthropic.claude-3-5-sonnet-20241022-v2:0`

---

## GitHub Copilot

```env
OPENREVIEW_PROVIDER=copilot
GITHUB_TOKEN=ghp_...
COPILOT_MODEL=gpt-4o
```

| Env var | Required | Default |
|---|---|---|
| `GITHUB_TOKEN` | Yes | — |
| `COPILOT_MODEL` | No | `gpt-4o` |

Requires a GitHub account with an active Copilot subscription. Sends VS Code editor identity headers (`copilot-integration-id: vscode-chat`) which are required by the Copilot API. Useful in GitHub Actions with `GITHUB_TOKEN` when the runner has Copilot access.

---

## OpenAI-compatible (generic)

The most flexible option. Works with any API that speaks the OpenAI chat completions format.

```env
OPENREVIEW_PROVIDER=openai-compatible
OPENAI_COMPAT_BASE_URL=https://api.groq.com/openai/v1
OPENAI_COMPAT_API_KEY=gsk_...
OPENAI_COMPAT_MODEL=llama-3.3-70b-versatile
OPENAI_COMPAT_PROVIDER_NAME=groq   # optional, shown in diagnostics
```

| Env var | Required | Default |
|---|---|---|
| `OPENAI_COMPAT_BASE_URL` | Yes | — |
| `OPENAI_COMPAT_API_KEY` | Yes | — |
| `OPENAI_COMPAT_MODEL` | Yes | — |
| `OPENAI_COMPAT_PROVIDER_NAME` | No | `openai-compatible` |

**Compatible services:** Groq, DeepSeek, xAI Grok, Together AI, Fireworks, Anyscale, Azure OpenAI, and any locally hosted compatible server.

---

## Local providers

All three local providers require no API key and run entirely on your machine. Quality depends heavily on the model you run.

### Ollama

```bash
ollama pull llama3.1:8b
```

```env
OPENREVIEW_PROVIDER=ollama
OLLAMA_MODEL=llama3.1:8b
# OLLAMA_BASE_URL=http://localhost:11434/v1   (optional, this is the default)
```

| Env var | Required | Default |
|---|---|---|
| `OLLAMA_MODEL` | Yes | — |
| `OLLAMA_BASE_URL` | No | `http://localhost:11434/v1` |

### LM Studio

```env
OPENREVIEW_PROVIDER=lm-studio
LM_STUDIO_MODEL=Llama-3.1-8B-Instruct
# LM_STUDIO_BASE_URL=http://localhost:1234/v1   (optional, this is the default)
```

| Env var | Required | Default |
|---|---|---|
| `LM_STUDIO_MODEL` | Yes | — |
| `LM_STUDIO_BASE_URL` | No | `http://localhost:1234/v1` |

### llama.cpp

```env
OPENREVIEW_PROVIDER=llamacpp
LLAMACPP_MODEL=default
# LLAMACPP_BASE_URL=http://localhost:8080/v1   (optional, this is the default)
```

| Env var | Required | Default |
|---|---|---|
| `LLAMACPP_MODEL` | Yes | — |
| `LLAMACPP_BASE_URL` | No | `http://localhost:8080/v1` |

**Note on local model quality:** Models smaller than ~13B parameters produce noticeably lower quality reviews — more false positives, less precise body text, occasional hallucinated file paths. GPT-4 class or Claude Sonnet class models are strongly recommended for production use.

---

## Multi-provider consensus (opt-in)

When `CONSENSUS_PROVIDERS` is configured, OpenReview calls multiple providers and merges findings that appear in at least two responses. This significantly reduces false positives at the cost of latency and token spend.

See `src/review/consensus-engine.ts` for implementation details.
