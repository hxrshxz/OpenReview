# Review Feature Wave Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add the next medium/high-value review features to OpenReview with checkpoint commits, while deferring full codebase indexing implementation and separately capturing an indexing strategy recommendation.

**Architecture:** Extend the existing shared GitHub-and-CLI review pipeline instead of introducing new subsystems. Land the work in waves: verify current partial features, add richer PR comment interaction, extend the review result contract for walkthroughs/suggestions/security mode, then add bounded feedback learning and inspection surfaces.

**Tech Stack:** TypeScript, Vitest, GitHub App webhooks, GitHub PR comments/reviews, SQLite state, existing shared review engine/provider pipeline.

---

### Task 1: Verify Existing Partial Features

**Files:**
- Modify: `tests/config/repo-config.test.ts`
- Modify: `tests/github/publisher.test.ts`
- Modify: `tests/review/provider-factory.test.ts`
- Modify: `tests/integration/m003-s03-self-host-ops.test.ts`

**Step 1: Write the failing tests**

Add assertions for:
- plain-English rules being applied through repo config
- path-scoped review behavior staying intact
- sticky summary update behavior
- local provider/runtime inspection coverage for `ollama`, `lm-studio`, `llamacpp`, `copilot`

**Step 2: Run tests to verify they fail**

Run:
`npm test -- tests/config/repo-config.test.ts tests/github/publisher.test.ts tests/review/provider-factory.test.ts tests/integration/m003-s03-self-host-ops.test.ts`

Expected: at least one assertion failure proving the current behavior is under-specified.

**Step 3: Write minimal implementation only if verification reveals a real gap**

Prefer test-only verification. Only touch production files if a current partial feature is actually broken.

**Step 4: Run tests to verify they pass**

Run the same targeted test set until green.

**Step 5: Commit**

`git add tests/config/repo-config.test.ts tests/github/publisher.test.ts tests/review/provider-factory.test.ts tests/integration/m003-s03-self-host-ops.test.ts`

`git commit -s -m "test(M005/S01): verify existing review feature surfaces"`

### Task 2: Add PR Comment Interaction Foundation

**Files:**
- Modify: `src/github/command-handler.ts`
- Modify: `src/github/webhook-handler.ts`
- Modify: `src/github/review-request.ts`
- Modify: `tests/github/command-handler.test.ts`
- Modify: `tests/github/webhook-handler.test.ts`
- Add: `tests/integration/m005-s02-pr-comment-interaction.test.ts`

**Step 1: Write the failing tests**

Cover:
- slash commands for deterministic actions
- lightweight freeform intent parsing for explain/summarize/security/rerun/suppress
- unsupported comments being ignored safely
- issue comment webhook flow creating the correct shared trigger intent

**Step 2: Run test to verify it fails**

Run:
`npm test -- tests/github/command-handler.test.ts tests/github/webhook-handler.test.ts tests/integration/m005-s02-pr-comment-interaction.test.ts`

Expected: failures for missing parsing/intent behavior.

**Step 3: Write minimal implementation**

Implement:
- bounded freeform intent detection, not open-ended chat
- explicit trigger source propagation through request building
- safe ignore path for irrelevant comments

**Step 4: Run test to verify it passes**

Run the same targeted tests until green.

**Step 5: Commit**

`git add src/github/command-handler.ts src/github/webhook-handler.ts src/github/review-request.ts tests/github/command-handler.test.ts tests/github/webhook-handler.test.ts tests/integration/m005-s02-pr-comment-interaction.test.ts`

`git commit -s -m "feat(M005/S02): add bounded PR comment interaction"`

### Task 3: Add Walkthrough Summary, Suggestion Blocks, and Security Mode

**Files:**
- Modify: `src/review/contracts.ts`
- Modify: `src/review/schema.ts`
- Modify: `src/review/prompt.ts`
- Modify: `src/review/review-engine.ts`
- Modify: `src/github/inline-publisher.ts`
- Modify: `src/github/publisher.ts`
- Modify: `src/cli/output-renderer.ts`
- Modify: `src/config/repo-config.ts`
- Modify: `tests/github/inline-publisher.test.ts`
- Modify: `tests/github/publisher.test.ts`
- Modify: `tests/cli/output-renderer.test.ts`
- Add: `tests/integration/m005-s03-review-contract-wave.test.ts`

**Step 1: Write the failing tests**

Cover:
- optional walkthrough fields rendered in PR summary and CLI output
- optional inline suggestion blocks rendered only for mapped/high-confidence findings
- repo config security mode flowing into prompt/request building
- backward compatibility when providers do not return new optional fields

**Step 2: Run test to verify it fails**

Run:
`npm test -- tests/github/inline-publisher.test.ts tests/github/publisher.test.ts tests/cli/output-renderer.test.ts tests/integration/m005-s03-review-contract-wave.test.ts`

Expected: failures for missing fields/rendering/mode propagation.

**Step 3: Write minimal implementation**

Implement:
- optional `walkthroughSummary`/risk sections on review results
- optional per-finding suggestion text rendered as GitHub suggestion blocks
- bounded security review mode in repo config and prompt generation

Do not build scanner infrastructure or autofix pipelines.

**Step 4: Run test to verify it passes**

Run the same targeted tests until green.

**Step 5: Commit**

`git add src/review/contracts.ts src/review/schema.ts src/review/prompt.ts src/review/review-engine.ts src/github/inline-publisher.ts src/github/publisher.ts src/cli/output-renderer.ts src/config/repo-config.ts tests/github/inline-publisher.test.ts tests/github/publisher.test.ts tests/cli/output-renderer.test.ts tests/integration/m005-s03-review-contract-wave.test.ts`

`git commit -s -m "feat(M005/S03): enrich review output and security mode"`

### Task 4: Add Feedback Learning and Inspection

**Files:**
- Modify: `src/github/command-handler.ts`
- Modify: `src/github/webhook-handler.ts`
- Modify: `src/github/review-request.ts`
- Modify: `src/storage/sqlite.ts`
- Modify: `src/http/runtime-inspection.ts`
- Modify: `src/http/admin-dashboard.ts`
- Modify: `tests/github/command-handler.test.ts`
- Add: `tests/review/feedback-learning.test.ts`
- Add: `tests/integration/m005-s04-feedback-learning.test.ts`

**Step 1: Write the failing tests**

Cover:
- explicit feedback intents like false positive, accepted risk, ignore, helpful/not helpful
- persistence of bounded repo/PR feedback state
- future review requests including feedback context
- inspection/admin surfaces exposing stored feedback safely

**Step 2: Run test to verify it fails**

Run:
`npm test -- tests/github/command-handler.test.ts tests/review/feedback-learning.test.ts tests/integration/m005-s04-feedback-learning.test.ts`

Expected: failures for missing persistence and request enrichment.

**Step 3: Write minimal implementation**

Implement explicit feedback only:
- no autonomous learning
- no cross-repo inference
- no full-codebase retrieval

Use stable finding fingerprints where possible and persist explicit reasons.

**Step 4: Run test to verify it passes**

Run the same targeted tests until green.

**Step 5: Commit**

`git add src/github/command-handler.ts src/github/webhook-handler.ts src/github/review-request.ts src/storage/sqlite.ts src/http/runtime-inspection.ts src/http/admin-dashboard.ts tests/github/command-handler.test.ts tests/review/feedback-learning.test.ts tests/integration/m005-s04-feedback-learning.test.ts`

`git commit -s -m "feat(M005/S04): add explicit review feedback learning"`

### Task 5: Research Future Indexing Direction

**Files:**
- Create: `docs/plans/2026-04-04-indexing-strategy-note.md`

**Step 1: Write the note from completed research**

Capture:
- vectorless/page indexing vs embedding-based RAG definitions
- code-review-specific tradeoffs
- recommendation: vectorless lexical/structural retrieval first, embeddings later as a secondary recall layer

**Step 2: Review the note for future implementation relevance**

Ensure it stays out of this feature wave and defines a later phased roadmap only.

**Step 3: Commit**

`git add docs/plans/2026-04-04-indexing-strategy-note.md`

`git commit -s -m "docs(M005): capture indexing strategy recommendation"`

### Task 6: Final Verification

**Files:**
- No required code edits

**Step 1: Run targeted feature suites**

Run:
`npm test -- tests/github/command-handler.test.ts tests/github/webhook-handler.test.ts tests/github/inline-publisher.test.ts tests/github/publisher.test.ts tests/cli/output-renderer.test.ts tests/review/provider-factory.test.ts tests/review/feedback-learning.test.ts tests/integration/m005-s02-pr-comment-interaction.test.ts tests/integration/m005-s03-review-contract-wave.test.ts tests/integration/m005-s04-feedback-learning.test.ts`

**Step 2: Run full suite**

Run:
`npm test`

Expected: all tests pass.

**Step 3: Final review checkpoint**

Run code review on the combined diff before any merge/PR step.

**Step 4: Commit any final test/doc adjustments**

`git add -A`

`git commit -s -m "test(M005): verify review feature wave"`
