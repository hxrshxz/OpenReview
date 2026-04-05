# OpenReview Comprehensive Hardening Roadmap

> **Status**: RESEARCH PHASE — gathering best practices before implementation
> **Created**: 2026-04-05
> **Branch**: `gsd/M004/S01`

---

## Phase 1: Wire Disconnected Features
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 1a. Connect security scanners to review pipeline
- `secret-scanner.ts` and `dependency-scanner.ts` exist but are dead code
- Wire scanner results into the review engine as additional findings
- Run scanners on every review (fast, deterministic, no LLM needed)

### 1b. Connect codebase index to review requests
- `buildGitHubReviewRequest` needs to load `codebaseContext` from SQLite
- Wire `store.findRepoIndex()` + `retrieveRelevantContext()` into the request builder
- Opt-in: only active when user has run `/openreview index`

### 1c. Implement `/openreview index` command handler
- Currently parsed but no handler calls `buildRepoTree`
- Connect webhook handler -> tree builder -> SQLite storage

### 1d. Add "no comments" message (Copilot-style)
- When review finds zero issues, post a clean message like Copilot:
  "OpenReview reviewed all changes and generated no comments"
- Avoids empty-looking check run

---

## Phase 2: Add Resilience
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 2a. Install @octokit/plugin-retry + @octokit/plugin-throttle
- Critical: No rate limit handling currently
- Apply to both `app-client.ts` and `publisher.ts` Octokit instances

### 2b. Add request timeouts to GitHub API calls
- Currently no timeout on any Octokit call
- Add configurable timeout (default 30s)

### 2c. Add webhook endpoint error boundary
- `app.ts:47-60` has no try/catch
- Return 400 for invalid webhooks, 500 for server errors

### 2d. Add overall pipeline timeout
- Review pipeline can hang indefinitely
- Add AbortController with 6-minute total timeout

### 2e. Per-comment error handling in inline publisher
- One failed comment aborts all remaining
- Wrap each `createReviewComment` in try/catch, continue on failure

### 2f. Publisher error handling
- All GitHub API calls in publisher are unprotected
- Add try/catch with retry for transient errors

### 2g. LLM provider resilience
- Add HTTP 429 retry with exponential backoff
- Increase timeout to 360 seconds (6 min)
- Remove Anthropic max_tokens cap
- Include `lastError.message` in failure diagnostics instead of `void lastError`

### 2h. Graceful shutdown
- Add SIGTERM/SIGINT handlers
- Wait for in-flight reviews, close DB cleanly

### 2i. Process-level error handlers
- Add `unhandledRejection` and `uncaughtException` handlers
- Log to structured logger before exit

---

## Phase 3: Fix Rendering Bugs
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 3a. Table cell sanitization
- `|` in diagnostics message/warnings breaks markdown table
- Add `sanitizeTableCell()` utility (escape `|`, strip newlines)

### 3b. Badge URL encoding
- `severityBadge()` doesn't URL-encode severity
- Add `encodeURIComponent()` for forward-compatibility

### 3c. Finding title sanitization
- `**` in finding titles breaks bold wrapping
- Escape or use HTML `<b>` tag

### 3d. Suggestion fence protection
- Triple backticks in `finding.suggestion` break the fence
- Research best approach to handle this edge case

### 3e. Multi-line verdict handling
- Newlines in verdict break blockquote
- Prefix each line with `> ` or replace newlines

---

## Phase 4: Extract Duplicated Code
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 4a. Create `src/github/formatting.ts`
- Extract `severityBadge()` (used by publisher + inline-publisher)

### 4b. Create `src/github/utils.ts`
- Extract `splitRepository()` (app-client + publisher)
- Extract `normalizePrivateKey()` (app-client + publisher)

### 4c. Create `src/shared/type-utils.ts`
- Extract `assertNever()` (3 files)

### 4d. Fix `mergeDiagnostics()` import
- `review-engine.ts` has private copy — import from `provider-helpers.ts`

### 4e. Extract `truncateDiff()` to shared utility
- Duplicated in `review-request.ts` + `local-review-request.ts`

### 4f. Delete dead code
- `extractKnownPaths()` in `diff-mapper.ts`
- `isReviewRunTerminal()` in `review-runner.ts`

### 4g. Fix `@types/better-sqlite3` placement
- Move from `dependencies` to `devDependencies`

---

## Phase 5: Improve Review Engine
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 5a. Add truncation notice to prompt
- When diff is truncated, tell LLM it's seeing partial diff

### 5b. Add binary file guidance to prompt
- Tell LLM to ignore binary file diffs

### 5c. Remove duplicate REVIEW_OUTPUT_CONTRACT
- Sent in both system message and responseSchema — wasteful

### 5d. Fix consensus fingerprint
- Remove severity from fingerprint so slight variance doesn't drop valid findings

### 5e. Add partial finding recovery
- One bad finding shouldn't invalidate entire result
- Keep valid findings, log invalid ones

### 5f. Allow line: 0 for file-level findings
- Change schema from `positive()` to `nonnegative()`

---

## Phase 6: Enhance Memory System
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 6a. Expand memory candidate list
- Add ecosystem-agnostic candidates (CONTRIBUTING.md, CODEOWNERS, pyproject.toml, go.mod, etc.)

### 6b. Improve memory scoring (replace bag-of-words)
- Research TF-IDF, path proximity, semantic approaches
- README shouldn't always win

### 6c. Fix stale memory handling
- Return degraded context instead of empty context
- Files rarely change between commits

### 6d. Implement cross-PR "gotchas" file
- Create per-repo `.openreview/gotchas.md` or similar
- Updated from feedback patterns across PRs
- Conditionally loaded in prompt ("YOU MUST READ THIS")
- Evolves over time as feedback accumulates

---

## Phase 7: Security Fixes
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 7a. Authenticate admin endpoints
- `/configz` and `/admin` are fully public
- Add shared-secret or token auth

### 7b. Remove default webhook secret
- Replace `'webhook-secret'` fallback with explicit throw

### 7c. Document Gemini API key risk
- API key in URL is Google's standard pattern
- Add warning log on startup when Gemini is selected

### 7d. Add URL protocol validation
- Restrict provider base URLs to http/https only

---

## Phase 8: Infrastructure
**Status**: [ ] Pending research | [ ] Researched | [ ] Implementing | [ ] Done

### 8a. Add ESLint + Prettier
- Basic TypeScript-aware config

### 8b. Split sqlite.ts God file (860 lines)
- schema.ts, mappers.ts, store.ts

### 8c. Extract provider fetch/retry pattern
- Shared `withRetry()` / `createHttpProvider()` to reduce boilerplate across 7 providers

---

## Completion Log

| Date | Phase | Items Completed | Commit |
|------|-------|----------------|--------|
| 2026-04-05 | Pre | Option B formatting implemented | `51f0dfc` |
| | | | |
