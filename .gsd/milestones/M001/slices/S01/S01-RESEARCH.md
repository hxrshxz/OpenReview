# S01 Research — GitHub App review loop

**Milestone:** M001  
**Slice:** S01 — GitHub App review loop  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Prove the first real hosted review loop:

- a repository can install the OpenReview GitHub App
- a `pull_request` webhook can trigger a review run
- the backend can fetch PR context and diff data
- the review engine can call OpenRouter with BYOK credentials
- GitHub receives a visible check status and PR-level summary

## Requirements this slice owns

Primary ownership for this research:

- **R001 — GitHub App repository connection**
- **R002 — Hosted PR review execution**
- **R004 — Bring-your-own-provider credentials**
- **R005 — OpenRouter-first provider abstraction**

This slice also lays groundwork for later requirements, especially failure visibility and shared GitHub/CLI contracts.

---

## Executive recommendation

Use **TypeScript/Node** for S01.

Why:

- GitHub App auth + installation-token flows are well supported through **Octokit**
- webhook verification has first-party patterns via **GitHub docs** and `@octokit/webhooks`
- OpenRouter already supports a simple **chat completions** path from Node, either with `@openrouter/sdk` or an OpenAI-compatible client pointed at `https://openrouter.ai/api/v1`
- the same typed contracts can be reused later by the CLI in S03

Recommended initial runtime shape:

1. **Webhook HTTP ingress**
2. **Fast async job enqueue / background runner**
3. **GitHub installation client factory**
4. **ReviewRequest builder**
5. **OpenRouter review executor**
6. **GitHub publisher** for check run + sticky PR summary

---

## Research findings

### 1) GitHub App is the correct integration shape for S01

The GitHub docs and Checks API strongly support the current roadmap choice:

- **Check runs can only be created/updated by GitHub Apps**
- installation access tokens are the right repo-scoped auth model for backend automation
- endpoint success depends on the app's granted permissions

This aligns directly with:

- **R001**: GitHub-native installation flow
- **R002**: hosted backend acting on repo events
- **D001 / D002**: hosted backend + GitHub App, GitHub-first

### 2) Installation-token auth should be the default execution identity

Recommended auth model:

- create an app-level client with `appId` + private key
- derive an **installation access token** per webhook delivery using the installation id in the payload
- use the installation-scoped client for all repo reads and writes

Why this matters:

- preserves repo scoping naturally
- fits GitHub App permissions cleanly
- avoids user OAuth complexity in M001/S01
- keeps the hosted backend stateless with respect to user sessions

### 3) Webhook security and handling constraints are non-negotiable

GitHub webhook docs highlight a few hard requirements:

- validate `X-Hub-Signature-256` against the **raw UTF-8 request body**
- use constant-time comparison
- respond within **10 seconds**
- only process the event types and actions you explicitly support
- use `X-GitHub-Delivery` for idempotency / replay protection

Implication for S01:

- webhook ingress must do **minimal work synchronously**
- verify signature -> record delivery id -> enqueue -> return `2xx`
- heavy work must happen asynchronously

### 4) Minimum useful webhook/event scope for S01

For the first proof path, subscribe only to what the slice needs.

Recommended webhook subscriptions for S01:

- **Required:** `pull_request`
- **Optional but useful:** `installation`, `installation_repositories`

Recommended `pull_request` actions to trigger review:

- `opened`
- `reopened`
- `synchronize`
- `ready_for_review`

Do **not** expand to command-trigger events yet. Defer comment-command handling to **S02**.

### 5) Minimal GitHub App permissions for the first loop

Recommended baseline permissions:

- **Metadata: read** — effectively required for app/repo context
- **Pull requests: read** — fetch PR metadata, changed files, diff context
- **Checks: write** — create/update check runs
- **Contents: read** — fetch repository content/config when needed and future-proof PR context gathering
- **One summary publication write path:**
  - **Issues: write** if the PR summary is published as an issue comment, or
  - **Pull requests: write** if the summary is published via a PR review/comment flow

Recommendation:

- prefer a **sticky issue comment** for the PR summary in S01
- therefore request **Issues: write** in addition to the read permissions above

Why sticky issue comment first:

- simpler update model than accumulating multiple comments
- easier to rerender on reruns
- easier to preserve one canonical “OpenReview summary” surface

Important implementation note:

- when GitHub rejects a request with insufficient permissions, inspect/log the `X-Accepted-GitHub-Permissions` response header during debugging

### 6) Checks API should be the primary status surface from day one

GitHub Checks research produced a few important constraints:

- only GitHub Apps can create/update check runs
- use a check run at the start of work (`queued` or `in_progress`)
- update it to `completed` with a clear conclusion and summary text
- GitHub enforces a high but finite limit on same-name check runs; prefer stable naming + update behavior

Recommended S01 behavior:

1. receive valid PR webhook
2. create check run: `in_progress`
3. execute review
4. update check run to `completed`
5. set conclusion based on engine outcome

Suggested conclusions for S01:

- `success` — review completed and summary published
- `failure` — review could not complete
- `neutral` — partial completion / degraded review / no actionable output

Even though full failure-visibility proof is owned later by S04, S01 should already carry these semantics so the system does not need a contract rewrite later.

### 7) PR context gathering should combine PR metadata + file list + raw diff

Useful GitHub API patterns confirmed during research:

- fetch PR metadata with `pulls.get`
- fetch raw unified diff using `pulls.get(... mediaType: { format: 'diff' })`
- fetch changed file metadata using PR file-list endpoints

Recommended S01 collection bundle:

- repo owner/name
- installation id
- PR number/url/title/body
- base ref + base sha
- head ref + head sha
- author login
- changed file list with status/additions/deletions
- raw unified diff text

Design caution:

- do **not** depend on a single API surface for all diff details
- file-level patch text may not always be dependable for every file shape; keep raw diff retrieval as a first-class input
- paginate changed files from the beginning; do not hard-code a single-page assumption

### 8) Fork PRs are a real edge case and should be treated as an early test risk

Checks API docs note an important limitation:

- check-suite/check-run behavior around pushes from **forked repositories** is not symmetric with same-repo branches, and `pull_requests` associations on check data may be incomplete

Implication:

- do not derive review identity from the check run's `pull_requests` array
- build identity from the webhook payload itself: `installationId + repo + prNumber + headSha`
- include a dedicated fork-PR verification case before calling S01 “done” operationally

For the first acceptance proof, a same-repo PR is the safest initial path, but fork PR behavior should be explicitly tracked as a known integration edge.

### 9) OpenRouter is a low-friction first provider path for S01

OpenRouter docs confirm a straightforward first implementation path:

- single endpoint: `https://openrouter.ai/api/v1/chat/completions`
- authenticate with `OPENROUTER_API_KEY`
- optional attribution headers:
  - `HTTP-Referer`
  - `X-OpenRouter-Title`
- usable through either:
  - `@openrouter/sdk`, or
  - an OpenAI-compatible client configured with OpenRouter base URL

Recommendation for S01:

- make **OpenRouter the only live provider implementation**
- still enforce a **provider abstraction boundary** in code so later providers plug into the same review engine contract

### 10) BYOK must be implemented as runtime config, not user-session config

Because **R004** is owned here, S01 must decide what “BYOK” means operationally.

Recommended M001/S01 interpretation:

- self-host/hosted runtime reads `OPENROUTER_API_KEY` from environment or secret store
- the backend never hardcodes or bundles provider credentials
- request/diagnostic paths must never log raw provider secrets

Open question for later product design:

- whether hosted multi-tenant OpenReview eventually stores per-user/per-installation keys

That is **not** required to retire S01 risk. For S01, a real BYOK deployment path using environment-provided secrets is enough.

### 11) Provider abstraction should start as a typed interface, not a provider registry framework

S01 should avoid overbuilding provider infrastructure.

Recommended interface boundary:

```ts
interface ReviewProvider {
  name: string;
  review(request: ReviewRequest): Promise<ReviewResult>;
}
```

Add one concrete implementation first:

- `OpenRouterReviewProvider`

Keep the abstraction light but explicit:

- provider name
- model id
- API key source
- timeout / retry policy
- normalized result + diagnostics

That is enough to satisfy **R005** without dragging S01 into broad adapter work.

### 12) The shared contracts should be defined now, even if S01 only publishes summary output

S01 is the first slice that feeds both the future GitHub flow and future CLI flow.

To avoid divergence, define the canonical contracts now.

Recommended `ReviewRequest` fields:

```ts
interface ReviewRequest {
  source: {
    kind: 'github-pr';
    deliveryId: string;
    installationId: number;
    eventAction: 'opened' | 'reopened' | 'synchronize' | 'ready_for_review';
  };
  repository: {
    owner: string;
    repo: string;
    fullName: string;
    defaultBranch?: string;
  };
  pullRequest: {
    number: number;
    title: string;
    body: string | null;
    htmlUrl: string;
    author: string;
    baseRef: string;
    baseSha: string;
    headRef: string;
    headSha: string;
    isDraft: boolean;
  };
  diff: {
    unifiedDiff: string;
    files: Array<{
      path: string;
      status: string;
      additions: number;
      deletions: number;
      patch?: string;
    }>;
  };
  reviewPolicy: {
    intent: 'bug-risk';
    instructions?: string;
    maxFiles?: number;
    maxChangedLines?: number;
  };
  provider: {
    provider: 'openrouter';
    model: string;
  };
}
```

Recommended `ReviewResult` fields:

```ts
interface ReviewResult {
  status: 'success' | 'partial' | 'failed';
  summaryMarkdown: string;
  findings: Array<{
    path: string;
    title: string;
    body: string;
    severity: 'high' | 'medium' | 'low';
    lineStart?: number;
    lineEnd?: number;
  }>;
  diagnostics: {
    provider: 'openrouter';
    model: string;
    latencyMs?: number;
    usage?: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    };
    warnings: string[];
    errorMessage?: string;
  };
  publication?: {
    checkRunId?: number;
    summaryCommentId?: number;
  };
}
```

Important design point:

- **S01 may only publish the summary + check**
- but `ReviewResult.findings` should still exist now so S02 can add inline comment publication without changing the engine contract

### 13) Review output should use a strict local contract, not rely on provider-specific magic

For S01, the safest route is:

- prompt the model for a constrained bug/risk review format
- parse and validate against a local schema
- if parsing fails, degrade gracefully to a failure/partial result instead of posting malformed GitHub output

Recommendation:

- keep the provider call simple
- treat contract validation as an OpenReview responsibility
- do not make S01 depend on advanced provider-specific response features unless they are clearly required

### 14) Minimal persistence is useful even in greenfield S01

The codebase is essentially empty, but S01 still benefits from lightweight persistence.

Recommended minimum state to persist:

- processed `X-GitHub-Delivery` ids for dedupe
- run record keyed by `repo + prNumber + headSha`
- current summary comment id
- current check run id

Why:

- avoids duplicate work on redeliveries
- supports sticky summary updates
- makes reruns and failure recovery easier later
- gives S04 something operationally real to build on

This does **not** require a heavy system. A small relational table set is enough.

---

## Recommended S01 implementation shape

### Ingress

- receive webhook at one endpoint
- capture raw body before JSON parsing
- verify signature using webhook secret
- reject invalid signatures early
- record delivery id for dedupe
- enqueue async review job
- return `202` or other `2xx` quickly

### Job execution

1. derive installation-scoped GitHub client
2. fetch PR metadata
3. fetch changed file list
4. fetch raw diff
5. create check run (`in_progress`)
6. build `ReviewRequest`
7. invoke `OpenRouterReviewProvider`
8. validate/normalize model output into `ReviewResult`
9. create or update sticky PR summary comment
10. update check run to `completed`

### Publication behavior

- one canonical summary comment per PR
- one stable check name, e.g. `OpenReview`
- clear markdown sections:
  - overall status
  - top findings count
  - notable risks
  - diagnostics when degraded

---

## Risks and unknowns that matter to delivery

### High-confidence risks

1. **Webhook correctness is more fragile than model calling**
   - bad raw-body handling or bad signature verification kills the loop before the model is involved

2. **Permission selection can silently block progress**
   - especially the write path used for PR summary publishing

3. **Duplicate delivery / stale synchronize jobs can cause noisy results**
   - without idempotency and head-SHA checks, the same PR may be reviewed multiple times incorrectly

4. **Large PRs can overwhelm naive context building**
   - S01 should introduce practical context limits early, even if full repo controls arrive in S02

5. **Fork PR behavior may differ from same-repo PRs**
   - must be tested explicitly

### Open questions still worth deciding during implementation

1. **Summary publication mechanism**
   - sticky issue comment is recommended for S01
   - PR review summary is possible but adds more publication complexity

2. **Persistence backing store**
   - exact choice remains open
   - S01 only needs lightweight durable run/dedupe state

3. **Initial model selection**
   - OpenRouter path is clear, but the exact default model should be chosen based on cost/latency/reasoning tradeoff during build

4. **Large-diff truncation policy**
   - should be explicit before implementation to avoid unpredictable prompt size growth

---

## Verification targets for S01

To retire the slice risk, the implementation should prove all of the following:

### Contract verification

- `ReviewRequest` and `ReviewResult` types/schemas exist
- webhook payload -> `ReviewRequest` mapping is tested
- provider output -> `ReviewResult` validation is tested
- GitHub publisher behavior is tested with fixture payloads

### Integration verification

- install GitHub App on a real test repository
- open PR in same repository
- webhook is received and signature-verified
- review job runs using installation token
- OpenRouter request succeeds with BYOK `OPENROUTER_API_KEY`
- GitHub check shows `in_progress` then final state
- sticky PR summary appears and updates on rerun/synchronize

### Failure/degraded-path verification

- invalid webhook signature returns unauthorized and does not enqueue work
- missing `OPENROUTER_API_KEY` produces visible failed/partial GitHub output instead of silent backend failure
- insufficient GitHub permission yields explicit diagnostics
- duplicate delivery id does not create duplicate review publication

### Edge verification

- `synchronize` on same PR triggers a fresh run for new head SHA
- draft -> ready-for-review transition triggers review when configured
- fork PR behavior is tested and documented, even if first acceptance targets same-repo PRs

---

## Suggested skill follow-up

Directly relevant skill discovery was limited.

Promising optional skill:

- **GitHub webhooks skill:** `npx skills add hookdeck/webhook-skills@github-webhooks`
  - useful for webhook delivery handling patterns and operational edge cases

Notes:

- no Octokit-specific skill was found in follow-up search
- installed built-in skills in this environment are not directly relevant to S01 research

---

## Sources used

Official / high-signal sources used in this research pass:

- GitHub Docs — **Choosing permissions for a GitHub App**
- GitHub Docs — **Validating webhook deliveries**
- GitHub Docs — **Best practices for using webhooks**
- GitHub REST Docs — **Check runs**
- GitHub REST Docs — **Pull requests**
- Context7 — **Octokit Rest** authentication and PR/diff examples
- Context7 — **Octokit Webhooks** schema references
- OpenRouter Docs — **Quickstart**

Research note:

- broad Brave-based web search was unavailable because `BRAVE_API_KEY` was not available during recovery; this did **not** block the slice because official docs and library docs were sufficient for S01

---

## Bottom line

S01 should be implemented as a **GitHub App + async webhook worker + installation-token Octokit client + OpenRouter provider adapter + sticky PR summary + Checks API publisher**.

That combination is the shortest credible path to retire the biggest milestone risk:

> a real PR event causes OpenReview to fetch PR context, call OpenRouter with BYOK credentials, and publish visible GitHub review status/output.
