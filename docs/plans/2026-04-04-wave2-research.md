# Wave 2 Research: Codebase Indexing + Feature Gap Analysis

*Date: 2026-04-04 | Research by 10 parallel agents*

---

## 1. PageIndex / Vectorless Indexing Approach

### What It Is

PageIndex (VectifyAI, MIT, ~24k stars) is a vectorless reasoning-based indexing framework for structured documents. The core principle: **similarity ≠ relevance**. Instead of encoding text into vectors and doing nearest-neighbor search, it builds a machine-readable **hierarchical JSON tree** (like a ToC), then uses an LLM to **navigate** that tree to find the right section — the way a human expert flips through a manual.

No embeddings. No vector database. No cosine similarity.

### How It Works

**Index build (once, offline):**
1. Detect ToC or heading structure from the document
2. Map section titles to page/line ranges
3. For sections exceeding size limits, recursively split into child nodes
4. LLM generates a `summary` string for each node
5. Output: a compact JSON tree of `{ node_id, title, start_index, end_index, summary, nodes[] }`

**Query time:**
1. Load the full JSON tree into LLM context (compact — fits easily)
2. Prompt: "Given this tree and query, which node IDs are relevant?"
3. LLM reads titles + summaries, returns ranked node IDs
4. Fetch raw content for those nodes → final answer with traceable citations

### Application to Codebase Indexing

| Document Concept | Code Equivalent |
|---|---|
| PDF sections | Modules / packages / files |
| TOC heading hierarchy | Directory tree + class/function hierarchy |
| Page range | Line ranges within files |
| Node summary | LLM description of what a module/function does |
| Cross-reference | Import/call chains |

**Practical approach for on-demand indexing:**
- When user triggers "index this repo", build a tree: `repo → packages → modules → classes → functions`
- Each leaf node = summary of what that function/class does + line range
- At review time, the review question triggers LLM tree navigation to relevant modules
- LLM fetches those bodies and reasons over them with full context

**What preprocessing is needed for code:**
- A step to extract the file/class/function hierarchy (tree-sitter or AST) to produce the same JSON tree format
- Markdown docs in the repo can be indexed as-is (PageIndex has native Markdown support via heading levels)

### Tradeoffs vs Vector RAG

| Dimension | PageIndex | Vector RAG |
|---|---|---|
| Accuracy (structured docs) | ~98.7% (FinanceBench) | ~50-80% |
| Query latency | High (multiple LLM calls) | Low (ms, vector lookup) |
| Query cost | High (inference each time) | Low |
| Scalability | Poor (no multi-doc routing) | Good (O(log n) ANN) |
| Explainability | Full trace | Opaque cosine |
| Cross-reference handling | Yes | No |

### Recommended Architecture for OpenReview

**Coarse:** vector/BM25 search over file and function names/summaries to identify relevant files from the full repo.  
**Fine:** PageIndex-style tree reasoning within those selected files to find the precise function/section being reviewed.

This combines vector scalability with the precision of structured reasoning.

### Limitations
- No multi-document routing (open problem in the project)
- High latency per query — not suitable for sub-second use
- Cost scales with query volume
- Cold-start: first index of a repo is slow
- Hardcoded for OpenAI (LiteLLM support added, but prompts tuned for GPT-4o)

---

## 2. Competitive Landscape

### CodeRabbit — The Market Leader

**What it does well:**
- PR walkthroughs with Mermaid sequence diagrams, effort score 1-5, linked issue assessment
- 40+ deterministic linters running in parallel alongside LLM
- Incremental re-review on new commits (only reviews changed diff)
- Conversational reply to its comments
- 1-click "Fix with AI" (agentic Autofix, Apr 2026)
- Adaptive learning from feedback over time
- Free for open-source repos (full Pro)
- SOC 2 Type II, GDPR, HIPAA, zero code retention

**Critical weaknesses:**
- **Diff-only** — no cross-file context; cannot see that an endpoint breaks an existing pattern
- **1/5 completeness score** on independent benchmarks — catches bugs but misses architectural depth
- **Noise problem** — cold-start produces ~80% noise; needs 1-2 weeks of training
- **No merge gating** — cannot block merges based on criteria
- **January 2025 RCE incident** — RuboCop linter escaped sandbox, leaked production API keys for 1M repos
- **CEO public meltdown** December 2025, significant reputation damage
- **Business logic blind** — cannot validate domain-specific correctness
- **Rate limits** on OSS plan: 200 files/hr

### Other Tools

**Greptile** — Full codebase semantic indexing before review. Best at cross-file pattern consistency (only tool that can say "you added an endpoint but didn't use the auth pattern every other endpoint uses"). $30/dev/mo + $1/review, most expensive.

**Qodo (PR-Agent)** — Only fully open-source self-hostable core (Apache 2.0). Multi-agent architecture with highest F1 (60.1%). Covers more platforms. ~25% FP rate. Free self-host costs ~$0.02-0.10/review.

**Ellipsis** — Precision-first (fewer but higher-quality comments). Proposes fixes as **side PRs** (unique). Flat pricing $20/dev/mo, no caps. GitHub only.

**Sourcery** — Deepest Python refactoring. Bundles SAST. Slowest speed.

**Bito** — Triple surface: Git PRs + IDE + CLI. Incremental re-review (only changed files). Jira spec validation (does this PR match the ticket?). SAST + OWASP built-in.

**GitHub Copilot** — Fastest (~30s). Zero setup. Weakest detection. Diff-only, no learning, no custom rules.

---

## 3. What Developers Actually Want (from 10+ community sources)

### Top 15 Most Requested Features

| # | Feature | Why It Matters |
|---|---|---|
| 1 | **Full codebase context** (not diff-only) | #1 complaint everywhere |
| 2 | **Severity tiers / signal filtering** | 80% of comments ignored without this |
| 3 | **Custom rules in natural language** (not YAML DSL) | Prose rules used; regex DSL configs abandoned |
| 4 | **Auto-fix with one-click apply** | Works for mechanical fixes; distrusted for logic |
| 5 | **Reproduction steps** for flagged bugs | Without repro: dismissed; with repro: fixed in 30s |
| 6 | **Learning from dismissals** | Tools that don't learn get disabled in 3 months |
| 7 | **BYOK (Bring Your Own API Key)** | Paying for inference twice is a real dealbreaker |
| 8 | **Confidence / risk score per PR** | Greptile data: 3.6x merge time difference by band |
| 9 | **PR summary / walkthrough** | Saves 5-10 min of context-gathering per PR |
| 10 | **Independent reviewer from code author** | "AI catching AI mistakes" — same model can't catch its own blind spots |
| 11 | **Cross-file / pattern detection** | Catching duplicate utility functions, auth pattern gaps |
| 12 | **Self-hostable / air-gapped** | Security-sensitive codebases need this |
| 13 | **Path-level rules** (stricter for auth/billing) | Highly requested by enterprise teams |
| 14 | **Trend dashboards** | Is quality improving over time? |
| 15 | **Flat-rate pricing** | Per-seat math blows up fast for small teams |

### What Makes Developers Disable Tools (The Death Spiral)

1. Bot posts 23 comments → read 3
2. Next PR → dismiss everything immediately
3. Configure to only run on explicit request
4. Team votes to remove
5. Never reinstall

**Root cause in every case:** Resolution rate drops below 50%, meaning triage costs more time than the tool saves.

**Documented real removal:** nvaccess/nvda, September 2024. PR merged: "turn off auto reviews from coderabbit." Signal/noise ratio was 1/5. Key triggers:
- Auto-reviews on draft PRs
- Reviews on janitorial work (typo fixes, cross-branch merges)
- No way to auto-exclude low-value PR types

### Features That Sound Good But Aren't Actually Used
- Chat with reviewer in PR comments (rarely used; devs want good initial comments)
- Architectural diagrams in PR summaries (generated; rarely consulted)
- Jira/Linear integration (listed; rarely used in practice)
- Full automated review without human in the loop (always results in regressions)

---

## 4. Security Review Gaps

### What LLM-based reviewers miss

| Category | Why LLMs Miss It |
|---|---|
| Second-order injection | Taint crosses file boundaries; LLMs don't trace data flows |
| Business logic flaws | Requires knowing intended behavior; no code pattern to match |
| Race conditions / TOCTOU | Requires understanding concurrent execution order |
| SSRF | Misses URL-fetch patterns in unusual shapes |
| IV reuse in crypto | Requires understanding object lifecycle |
| Timing attacks | Subtle — `==` vs constant-time comparison |
| IDOR / missing auth checks | Logic-level, no pattern; must understand ownership model |
| Supply chain / slopsquatting | 19.7% of package recommendations are fabricated |

**Copilot on WebGoat (engineered to contain OWASP Top 10):** 1,011 files reviewed, **one comment — about a typo.** Developers interpreted absence of flags as safety. This is the most dangerous failure mode.

### Recommended Layered Security Architecture

```
Pre-commit:   gitleaks (secret detection) + Semgrep custom rules
PR level:     LLM reviewer + Snyk Code (taint analysis)
Scheduled:    CodeQL full scan + TruffleHog sweep + OSV-Scanner SCA
Human:        Business logic, auth architecture, crypto design
```

The critical insight: **78.3% of confirmed vulnerabilities were flagged by only 1 SAST tool** out of 5. Running a single scanner misses most true positives.

---

## 5. Auto-Fix Patterns

### GitHub Suggestion Blocks
- Replace exact lines the comment is anchored to
- Multi-line: select range via `start_line` + `line` in the API
- Person clicking "Commit suggestion" is the committer; reviewer gets `Co-authored-by:` automatically
- **Cannot span multiple files** — cross-file fixes require bot commits or stacked PRs

### Safe vs Needs Review
**Safe to auto-fix:** formatting, import ordering, linting rule violations, typos, trivial type annotations  
**Needs human review:** logic changes, renames, security-relevant code, cross-file changes, crypto, API surface

### Multi-file Fix Delivery Options
1. **Stacked PR** (CodeRabbit Autofix, Copilot cloud agent) — agent commits all changes to new branch, opens PR against feature branch
2. **Multi-agent orchestration** (Augment) — specialist agents apply changes in parallel, PR opened with full change summary
3. **Isolated VM** (Cursor Bugbot) — runs tests, iterates on failures, delivers result

### Trust Data
- 96% of developers do not fully trust AI-generated code without manual review
- Auto-fix trusted for mechanical/deterministic changes
- Distrusted for semantic/logic changes
- Cursor Bugbot: 52% → 70%+ resolution rate by switching to multi-pass consensus filtering

---

## 6. Novel Features (2025-2026)

### Agentic Review Loops
- **Copilot CCR (Oct 2025):** Tool-calling before commenting — fetches directory structure, cross-file references. Hands off to coding agent via `@copilot` → stacked PR with fixes
- **Qodo PR Resolver:** Pulls all review issues, auto-fixes in priority order (security first), posts inline replies documenting what changed and why
- **CodeRabbit Autofix (Apr 2026):** Extracts machine-parseable "Prompt for AI Agents" blocks from each comment, applies all fixes, verifies build, delivers as commit or stacked PR

### Multi-Model / Multi-Pass Consensus
**Key data (Zylos Research, Feb-Mar 2026):**
- Single-pass: 42-48% bug detection accuracy
- Iterative multi-model: 3-5x more bugs caught
- Production PRs required **9-11 rounds** to reach zero confirmed bugs
- Fix-induced bugs (new bugs introduced by fixes) are a major invisible class

**SWR-Bench:** Multi-review aggregation → +43.67% F1 over single-pass.

**Cursor BugBot:** 52% → 70%+ resolution rate via 8-pass majority voting (only surface findings appearing in majority of passes).

### Persistent Learning Memory
- **Gemini Code Assist (Nov 2025):** Extracts natural-language rules from merged PR interactions. When dev overrides AI suggestion and merges anyway, agent stores a rule. Applied to filter future suggestions *before* posting.
- **Qodo PR Knowledge System:** Indexes entire PR history. Tracks which suggestions led to code changes vs. were ignored. **Finding Recommendation Agent** compares new issues against historical situations to prioritize actionable findings.

### Impact / Blast Radius Analysis
- **TDAD (arXiv 2603.17973):** AST-based code-test dependency graph with 4 node types + 5 edge types. Identifies which tests are affected by each change. 70% regression reduction.
- **`whobreaks`:** Open-source TypeScript tool. Dependency graph + impact analysis + MCP server.
- **Augment Code:** Cross-service change prediction for distributed systems.

### PR Size / Complexity Meta-Feedback
**Universal gap** — no tool does this well. Every tool flags line-level bugs; none say "this PR does too many unrelated things, split it." This is consistently cited as a missing high-value feature.

---

## 7. Custom Rules — What Works

### Formats in Use
- **CodeRabbit:** Natural language in YAML — plain prose instructions, path-scoped with globs. Most adopted format.
- **Sourcery:** Pattern-matching DSL for static rules (Python only) + plain English for AI review rules
- **Qodo:** Web portal — central governance, not version-controlled. Auto-generates rules from PR history (3 months minimum).
- **Bito:** Dashboard rules, learned from 3 dismissals of same suggestion.

### What Makes Rules Fail
1. Vague rules produce noise ("write clean code" → useless)
2. Rules drift as codebase evolves; no automated detection
3. No conflict detection between rules (two tools have this: Qodo for auto-conflict, nothing else)
4. Rules in multiple places (`.cursorrules`, `.coderabbit.yaml`, `.sourcery.yaml`) diverge
5. No measurement — teams don't know if a rule is helping
6. Maintenance never happens — written once, left to decay

### Key Insight
Including *why* in rules produces much better review comments: `"Flag subprocess calls with shell=True because it creates command injection risk"` > `"Flag subprocess calls with shell=True"`.

---

## 8. What OpenReview Already Has (No Need to Re-Implement)

- All major providers including BYOK (anthropic, gemini, openai, bedrock, vertex, ollama, lm-studio, llamacpp, copilot, openrouter, openai-compatible)
- Inline suggestion blocks for high-confidence findings
- PR walkthrough + risk summary
- Security mode
- Explicit feedback learning (false_positive, accepted_risk, helpful, not_helpful)
- Path-scoped custom rules
- Self-hosted deployment
- Bounded PR comment interaction

---

## 9. Feature Priority Matrix — What to Build Next

### TIER 1 — Highest Value / Biggest Gaps

| Feature | Why | Effort |
|---|---|---|
| **On-demand codebase indexing** (PageIndex-style, vectorless) | #1 requested; only Greptile does this well; critical for cross-file context | High |
| **Severity tiers with comment budget** (critical/high/medium/nit) | 80% noise problem root fix; Cursor BugBot: 52%→70% resolution rate by filtering | Medium |
| **Multi-pass consensus filtering** | Same evidence — only surface findings appearing in majority of N passes | Medium |
| **Reproduction steps in findings** | Without repro: dismissed. With repro: fixed in 30s. Huge signal quality improvement | Medium |
| **PR size / complexity meta-feedback** | Universal industry gap — nobody does this | Low |

### TIER 2 — High Value / Significant Gaps

| Feature | Why | Effort |
|---|---|---|
| **Incremental re-review** (only changed hunks on push) | Reduces noise on iterative PRs; CodeRabbit does this | Medium |
| **Auto-fix agentic loop** (stacked PR delivery for multi-file fixes) | Closes review→fix loop; Copilot CCR, CodeRabbit Autofix have this | High |
| **Missing test coverage detection** | Martin Alderson's CI prompt; Qodo flags requirement gaps | Medium |
| **Breaking change detection** | Cross-file awareness needed; `whobreaks` pattern | Medium |
| **Duplicate code detection** | AI generates 4x more duplicates; needs cross-file awareness | Medium (needs indexing) |

### TIER 3 — Medium Value / Nice to Have

| Feature | Why | Effort |
|---|---|---|
| **Review analytics dashboard** | Team-level quality trends; Codacy praised specifically for this | Medium |
| **Impact / blast radius analysis** | What else does this change affect? | High (needs indexing) |
| **OWASP/CWE structured tags in output** | Findable, filterable security output | Low |
| **Secret detection integration** (gitleaks/TruffleHog) | Currently zero secret detection | Low |
| **OSV-Scanner SCA** (dependency vulnerability) | Free, covers 20+ ecosystems | Low |
| **PR walkthrough grouped by concern** (not by file) | CodeRabbit does this; big UX improvement | Low |
| **Non-technical business-impact summary** | "What The Diff" approach; useful for PMs/changelogs | Low |

### EXPLICITLY NOT BUILDING (deferred / out of scope)

- Full conversational threaded PR chat
- Persistent cross-PR learning memory (complex, needs infra)
- Jira/Linear issue tracker integration
- Advanced architecture diagrams
- Pricing/billing features

---

## 10. Proposed Implementation Order (Next Session)

### Phase 1 — Noise Reduction (Highest ROI, no indexing needed)
1. Severity tiers: add `severity: critical | high | medium | low | nit` to finding schema
2. Comment budget: configurable max comments per PR, prioritized by severity
3. Multi-pass consensus: run review N times (configurable, default 3), only surface findings appearing in majority of passes
4. Reproduction steps: add `reproductionSteps` optional field to findings — prompt must include it for code/logic issues
5. PR meta-feedback: analyze PR size, file count, concern clustering → add to risk summary

### Phase 2 — On-Demand Codebase Indexing (PageIndex-style)
1. On-demand trigger: new command `/openreview index` or GitHub check "Index codebase"
2. Tree builder: walk repo via GitHub API → extract file/class/function hierarchy using tree-sitter wasm
3. Node summarizer: LLM generates one-paragraph summary per node, stored in SQLite with `repo + sha`
4. Index storage: `repo_index` table in SQLite — `(repo, sha, tree_json)`, replace on new sha
5. Review integration: at review time, if index exists, use LLM tree navigation to fetch relevant context before prompting
6. UI surface: show index status in admin dashboard + runtime inspection

### Phase 3 — Security + SCA
1. Add `owasp_category` and `cwe_id` optional fields to findings
2. Secret detection via gitleaks CLI integration (runs on diff)
3. OSV-Scanner SCA for dependency file changes (`package-lock.json`, `requirements.txt`, etc.)
4. Structured security report section separate from code quality findings

---

## Key Statistics to Remember

- **80%** of AI review comments are noise on unconfigured tools
- **78%** of teams ignore >50% of AI feedback
- **34%** have stopped reading AI comments entirely
- **52% → 70%+** resolution rate improvement from multi-pass consensus (Cursor BugBot)
- **9-11 rounds** needed for iterative multi-model review to reach zero confirmed bugs (Zylos)
- **19.7%** of AI package recommendations are fabricated (slopsquatting)
- **78.3%** of confirmed vulnerabilities flagged by only 1 of 5 SAST tools
- **$130k/year** wasted in triage at 10-person team with 15% FP rate
- CodeRabbit Jan 2025: RCE leaked **entire production environment** including GitHub App key for **1M repos**
