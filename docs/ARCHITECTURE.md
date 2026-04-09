# Architecture

OpenReview is a TypeScript/ESM project that runs as both a **GitHub App server** and a **local CLI tool**. Both paths share one unified review pipeline — the source adapter (webhook vs local git diff) is the only thing that changes.

---

## Full system diagram

```
  ┌─────────────────────────────────────────────────────────────────────────┐
  │                            GitHub App Path                               │
  │                                                                          │
  │  GitHub sends webhook                                                    │
  │   pull_request (opened / synchronize / ready_for_review)                │
  │   issue_comment (/openreview rerun / review path ...)                   │
  │              │                                                           │
  │              ▼                                                           │
  │  src/http/server.ts  (Fastify, port 3000)                               │
  │   ├── HMAC-SHA256 signature verification (raw body)                     │
  │   └── delivery dedup (SQLite webhook_deliveries, by delivery ID)        │
  │              │                                                           │
  │              ▼                                                           │
  │  src/github/webhook-handler.ts                                           │
  │   ├── pull_request events → reviewRunner.schedulePullRequestReview()    │
  │   └── issue_comment events → commandHandler → reviewRunner              │
  │              │                                                           │
  │              ▼                                                           │
  │  src/jobs/review-runner.ts                                               │
  │   ├── deduplicate by (repo + PR + headSHA)                              │
  │   ├── create review_run record  (phase: collecting_context)             │
  │   ├── publisher.publishReviewStarted() → Check Run: in_progress         │
  │   ├── getIncrementalDiff()  (compare commits API, null fallback)        │
  │   └── buildGitHubReviewRequest()                                        │
  │         ├── getPullRequest()           title, body, headSha             │
  │         ├── listPullRequestFiles()     changed files                    │
  │         ├── getPullRequestDiff()       unified diff                     │
  │         ├── loadRepoReviewConfig()     .openreview.yml                  │
  │         ├── loadGitHubReviewMemory()   README, package.json... (BM25)   │
  │         ├── loadGotchas()             learned SUPPRESS/CAUTION patterns │
  │         └── loadRepoRules()           .openreview/rules.md              │
  │              │                                                           │
  └──────────────│───────────────────────────────────────────────────────────┘
                 │
  ┌──────────────│───────────────────────────────────────────────────────────┐
  │              │                      CLI Path                             │
  │              │                                                           │
  │              │  openrev review --staged / --committed / --all            │
  │              │         │                                                 │
  │              │  src/cli/commands/review.ts                               │
  │              │   ├── collectLocalGitDiff()   git diff (staged/etc.)     │
  │              │   ├── loadLocalRepoReviewConfig()  .openreview.yml       │
  │              │   └── loadLocalReviewMemory()  README, package.json...   │
  │              │         │                                                 │
  └──────────────│─────────│─────────────────────────────────────────────────┘
                 │         │
                 └────┬────┘
                      │
                      ▼
  ╔═════════════════════════════════════════════════════════════════════════╗
  ║                     Unified Review Pipeline                              ║
  ║                   src/review/review-pipeline.ts                          ║
  ║                                                                          ║
  ║  Input (PipelineInput)                                                   ║
  ║   ├── request          ReviewRequest (diff, files, memory, policy)       ║
  ║   ├── rawDiff          Original diff for security scanners               ║
  ║   ├── fileContents     File contents for tree-sitter (server path)       ║
  ║   ├── prMetadata       PR title, body, commit messages                   ║
  ║   └── changedFileContents  For dependency scanner                        ║
  ║                                                                          ║
  ║  Stage 1 ─ filterFiles          src/shared/file-filters.ts               ║
  ║             33 default exclusion patterns                                ║
  ║             (lock files, images, fonts, generated code, sourcemaps)      ║
  ║                    │                                                     ║
  ║  Stage 2 ─ preprocessDiff       src/shared/diff-utils.ts                ║
  ║             char cap + line cap                                          ║
  ║             + src/shared/diff-formatter.ts                               ║
  ║             LLM-friendly format: ---new_hunk--- / ---old_hunk---         ║
  ║             with 1-based line numbers on added/context lines             ║
  ║                    │                                                     ║
  ║  Stage 3 ─ enrichContext        src/shared/context-expander.ts           ║
  ║             tree-sitter WASM: expand hunks to enclosing                  ║
  ║             function/method/class boundaries (max 3× hunk size)         ║
  ║             graceful fallback: passthrough if parser unavailable         ║
  ║                    │                                                     ║
  ║                    ├──────────────────────────────────────┐              ║
  ║                    │         [Promise.allSettled]          │             ║
  ║  Stage 4 ─ reviewEngine         Stages 6 ─ scanners       │             ║
  ║             src/review/review-engine.ts   │               │             ║
  ║             instruction-sandwich prompt   ├─ secret-scanner             ║
  ║             TypeScript schema in prompt   │  (regex-based credentials)  ║
  ║             → LLM call (any provider)     └─ dependency-scanner         ║
  ║             → parse + normalize JSON         (OSV advisories on         ║
  ║             → ReviewFinding[]                changed lockfiles)          ║
  ║                    │                              │                      ║
  ║                    └──────────────────────────────┘                     ║
  ║                    │                                                     ║
  ║  Stage 5 ─ selfReflect          src/review/reflection.ts    [optional]  ║
  ║             second LLM call scores each finding 0–10                    ║
  ║             drops findings below threshold (default: 5)                 ║
  ║             sorts survivors by score, caps at maxFindings               ║
  ║             graceful fallback: all findings pass if LLM call fails      ║
  ║                    │                                                     ║
  ║  Stage 7 ─ mergeFindings                                                ║
  ║             dedup scanner vs LLM on same path+line+category             ║
  ║             sort by severityRank (critical first)                       ║
  ║                    │                                                     ║
  ║  Stage 8 ─ qualityFilter        src/review/quality-filter.ts            ║
  ║             score = confidence_weight × severity_weight                  ║
  ║             gate: score ≥ 0.3  (skip for critical findings)             ║
  ║             noise blocklist: 9 regex patterns (style/preference noise)   ║
  ║             severity floor: --severity CLI flag                          ║
  ║             hard cap: max 7 findings                                     ║
  ║                    │                                                     ║
  ║  Stage 9 ─ fingerprint          src/review/finding-fingerprint.ts       ║
  ║             SHA-256(path.lower() + '::' + severity + '::' + title.lower())║
  ║             first 16 hex chars — stable across line number shifts        ║
  ║                                                                          ║
  ║  Output (PipelineResult)                                                 ║
  ║   ├── result              ReviewResult { outcome, summary, findings[] }  ║
  ║   ├── filterBreakdown     { confidence, noise, severity, capped, total } ║
  ║   ├── scannerDiagnostics  { secretsFound, dependencyVulns }              ║
  ║   ├── reflectionDiagnostics  { dropped, diagnostics[] }                  ║
  ║   └── fingerprints        Map<findingIndex, fingerprint>                 ║
  ║                                                                          ║
  ╚═════════════════════════════════════════════════════════════════════════╝
                      │
         ┌────────────┴──────────────┐
         │                           │
         ▼ GitHub App                 ▼ CLI
  ┌────────────────────────┐  ┌────────────────────────────┐
  │  src/github/publisher  │  │  src/cli/output-renderer   │
  │                        │  │                            │
  │  store.updateReviewRun │  │  text  → color table       │
  │                        │  │  json  → raw JSON stdout   │
  │  inline PR comments    │  │  agent → compact format    │
  │  (file + line pos)     │  │                            │
  │                        │  │  exit 0  clean             │
  │  sticky summary        │  │  exit 1  findings above    │
  │  <!-- openreview:summary   │         --fail-on          │
  │  <!-- openreview:meta  │  └────────────────────────────┘
  │    sha=<head>          │
  │    fingerprints=[...]  │
  │                        │
  │  Check Run conclusion  │
  │  success|neutral|fail  │
  └────────────────────────┘
```

---

## Module map

```
src/
│
├── cli/                         Local CLI entrypoint
│   ├── index.ts                 Binary entrypoint (bin: openrev)
│   ├── program.ts               Argument parsing (cac)
│   ├── commands/review.ts       review command — wires pipeline for CLI
│   ├── git-diff.ts              git diff collector (staged/worktree/committed/all)
│   ├── local-review-request.ts  Builds ReviewRequest from local git state
│   └── output-renderer.ts       Terminal rendering (text / json / agent)
│
├── config/                      Configuration loading
│   ├── env.ts                   Server env vars (Zod schema + validation)
│   ├── local-repo-config.ts     Local .openreview.yml loader
│   └── repo-config.ts           Shared path-inclusion logic
│
├── github/                      GitHub App integration
│   ├── webhook-handler.ts       Event router + HMAC-SHA256 signature verification
│   ├── app-client.ts            GitHub API client (Octokit + App auth)
│   ├── review-request.ts        Builds ReviewRequest from GitHub API data
│   ├── publisher.ts             Check runs + sticky comment + inline orchestration
│   ├── inline-publisher.ts      Per-finding inline PR comment creation
│   ├── diff-mapper.ts           Maps finding line numbers to PR diff positions
│   ├── command-handler.ts       /openreview slash command parser
│   └── repo-config.ts           .openreview.yml loader via GitHub API
│
├── http/                        Fastify server
│   ├── app.ts                   Route registration + plugin setup
│   ├── server.ts                Process entry point
│   ├── admin-dashboard.ts       Admin UI routes
│   ├── auth.ts                  Admin auth middleware
│   └── runtime-inspection.ts    /configz + /readyz handlers
│
├── indexing/                    Codebase index (opt-in)
│   ├── tree-builder.ts          AST-based repo tree construction
│   └── index-retrieval.ts       Relevant-node selection for prompt context
│
├── jobs/                        Review orchestration
│   └── review-runner.ts         Schedules reviews, deduplicates, stores results
│
├── observability/
│   └── logger.ts                Structured JSON logger (pino-compatible)
│
├── review/                      Core AI review logic
│   ├── contracts.ts             All shared types (ReviewRequest, ReviewResult,
│   │                               PipelineInput, PipelineResult, ReviewFinding...)
│   ├── review-pipeline.ts       Unified 9-stage pipeline
│   ├── review-engine.ts         Prompt → LLM → parse → normalise
│   ├── prompt.ts                Prompt builder (instruction sandwich + schema)
│   ├── schema.ts                Zod schemas + parse/normalise helpers
│   ├── quality-filter.ts        Severity-weighted gating + hard finding cap
│   ├── reflection.ts            Self-reflection pass (second LLM scoring)
│   ├── finding-fingerprint.ts   Stable SHA-256 fingerprint per finding
│   ├── finding-reconciler.ts    New / persisting / resolved finding diff
│   ├── repo-rules.ts            .openreview/rules.md loader
│   ├── review-memory.ts         Repo context (README, package.json, docs...)
│   ├── review-memory-retrieval.ts  BM25-ranked context selection
│   ├── review-gotchas.ts        Learned patterns with confidence decay
│   ├── consensus-engine.ts      Multi-provider consensus (opt-in)
│   ├── path-normalizer.ts       Normalise finding paths against known diff paths
│   ├── provider-factory.ts      Instantiates the configured LLM provider
│   ├── provider-helpers.ts      Retry, timeout, diagnostics helpers
│   ├── openrouter-provider.ts
│   ├── anthropic-provider.ts
│   ├── openai-compatible-provider.ts  (also used by openai/ollama/lm-studio/llamacpp)
│   ├── bedrock-provider.ts
│   ├── copilot-provider.ts
│   ├── gemini-provider.ts
│   └── vertex-provider.ts
│
├── security/                    Static analysis scanners
│   ├── secret-scanner.ts        Regex-based secret/credential detection
│   └── dependency-scanner.ts    OSV advisory lookup for changed lockfiles
│
├── shared/                      Cross-cutting utilities
│   ├── diff-utils.ts            Char + line truncation (preTruncateDiff)
│   ├── diff-formatter.ts        LLM-optimised diff format (new_hunk / old_hunk)
│   ├── file-filters.ts          DEFAULT_EXCLUDED_PATTERNS + diff section filter
│   ├── file-ordering.ts         Smart file priority + grouping for prompt ordering
│   ├── context-expander.ts      tree-sitter function boundary expansion
│   ├── tree-sitter-loader.ts    Lazy WASM grammar loader + parser cache
│   ├── retry.ts                 Exponential backoff with jitter
│   └── type-utils.ts            TypeScript utility types
│
└── storage/                     Persistence (better-sqlite3)
    ├── schema.ts                CREATE TABLE + ensureColumn migrations
    ├── sqlite.ts                Database initialisation
    ├── store.ts                 CRUD: review runs, feedback, gotchas, repo index
    └── mappers.ts               Row → typed record mappers
```

---

## Memory and learning

```
  ┌────────────────────────────────────────────────────────────────────┐
  │                    Memory & Learning System                         │
  │                                                                     │
  │  review_memory (per-repo, populated on first review)               │
  │   ├── source: README.md, package.json, tsconfig, docs/*.md         │
  │   ├── retrieval: BM25 ranking against changed file paths           │
  │   └── injection: top-3 sources as "Repo Memory" in user prompt     │
  │                                                                     │
  │  repo_gotchas (learned from user feedback signals)                 │
  │                                                                     │
  │   Pattern types:                                                    │
  │    SUPPRESS  — known false positives (rate [ignore])               │
  │    CAUTION   — fragile areas (historical bugs here)                │
  │    CONVENTION — team coding conventions                             │
  │                                                                     │
  │   Lifecycle:                                                        │
  │    new → confidence: 1.0                                           │
  │    reinforced → +0.1 (cap 1.0), last_reinforced_at updated        │
  │    time passes → confidence × 0.95^weeks_since_reinforced          │
  │    < 0.3 → not injected into prompt                                │
  │    > 0.7 + SUPPRESS → post-review findings dropped                 │
  │                                                                     │
  │   Injection in prompt:                                              │
  │    [IGNORE] <description>   (SUPPRESS patterns)                    │
  │    [ENFORCE] <description>  (CONVENTION patterns)                  │
  │    capped at ~3000 estimated tokens                                 │
  │                                                                     │
  │  .openreview/rules.md (committed to the repo, team-maintained)     │
  │   injected verbatim into system prompt (max 2000 chars)            │
  │                                                                     │
  └────────────────────────────────────────────────────────────────────┘
```

---

## Storage schema

```
  SQLite (better-sqlite3, single file, synchronous API)
  ┌─────────────────────────────────────────────────────────────────────┐
  │                                                                      │
  │  webhook_deliveries                                                  │
  │   delivery_id TEXT PRIMARY KEY                                       │
  │   received_at  INTEGER                                               │
  │   Purpose: prevent duplicate webhook processing (delivery dedup)    │
  │                                                                      │
  │  review_runs                                                         │
  │   id, repo, pr_number, head_sha, phase, outcome, created_at...      │
  │   phase: collecting_context → queued → reviewed                     │
  │   outcome: success | neutral | failure                               │
  │                                                                      │
  │  review_publications                                                 │
  │   review_run_id, check_run_id, summary_comment_id...                │
  │   Tracks GitHub surfaces (check run + comment) for update-not-create│
  │                                                                      │
  │  review_feedback                                                     │
  │   finding_fingerprint TEXT                                           │
  │   action: accepted | dismissed | false_positive | rate_limited      │
  │   Purpose: user feedback signals that drive gotcha learning          │
  │                                                                      │
  │  repo_gotchas                                                        │
  │   type: SUPPRESS | CAUTION | CONVENTION                              │
  │   confidence REAL NOT NULL DEFAULT 1.0                               │
  │   last_reinforced_at INTEGER                                         │
  │   reinforcement_count INTEGER                                        │
  │                                                                      │
  │  repo_index                                                          │
  │   AST-based codebase tree nodes (for context enrichment opt-in)     │
  │                                                                      │
  └─────────────────────────────────────────────────────────────────────┘
```

---

## Incremental review

```
  On PR push (synchronize event):
  ├── Compare commits: base_sha → head_sha (GitHub compare API)
  ├── If compare available: build incremental diff from changed files only
  └── If compare fails: fall back to full PR diff (getCompleteDiff)

  Finding reconciliation (finding-reconciler.ts):
  ├── new        — fingerprint not seen in previous review metadata
  ├── persisting — fingerprint in <!-- openreview:meta --> from last review
  └── resolved   — was in previous meta but not in current findings

  Review metadata (persisted in sticky PR comment):
  <!-- openreview:meta sha=<headSha> fingerprints=["abc1","def2",...] ts=... -->
```

---

## Key design decisions

| Decision | Rationale |
|---|---|
| Unified pipeline for CLI + server | Single source of truth; prevents quality divergence between local and CI reviews |
| Instruction sandwich in prompt | "Lost in the middle" research: restating rules near generation improves compliance |
| TypeScript interface in prompt | PR-Agent's Pydantic-in-prompt pattern — forces grounded, consistent JSON output |
| Negative constraints | "Do NOT suggest comments/docstrings" beats enumeration of what to look for |
| Self-reflection pass | Second LLM scoring 0–10 cuts false positives with minimal latency cost |
| Hard 7-finding cap | Research: diminishing returns past 5, trust erosion past 7 |
| Severity-weighted confidence gate | `score = confidence_weight × severity_weight ≥ 0.3` filters low-signal findings |
| tree-sitter function expansion | LLM gets whole-function context instead of raw 3-line hunks (LAURA framework) |
| Finding fingerprinting | SHA-256 of `path + severity + title` — survives line number changes and rephrasing |
| Confidence decay on gotchas | `0.95^weeks` — unreinforced patterns fade in ~15 weeks to prevent stale suppression |
| BM25 memory selection | Scored retrieval beats recency-only or random selection for repo context |
| Promise.allSettled for scanners | LLM review and security scanners run in parallel; any failure is isolated |

---

## Further reading

- [PIPELINE.md](PIPELINE.md) — stage-by-stage pipeline detail with thresholds and algorithms
- [CONFIGURATION.md](CONFIGURATION.md) — environment variables and `.openreview.yml` reference
- [PROVIDERS.md](PROVIDERS.md) — LLM provider setup, model recommendations, local providers
