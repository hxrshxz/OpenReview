---
status: verifying
trigger: "TASK: Root-cause debug the remaining false-positive behavior in the PR comment interaction parser, then implement the minimal correct fix."
created: 2026-04-04T11:29:09+05:30
updated: 2026-04-04T11:40:56+05:30
---

## Current Focus

hypothesis: Confirmed root cause: broad positive regex grammar with narrow blacklist exceptions allowed meta-questions to be treated as actionable intents.
test: Review passing targeted test results against original failure modes and updated boundary coverage.
expecting: All targeted parser/plumbing tests stay green and demonstrate bounded actionable-only behavior.
next_action: summarize root cause, files changed, behavior model, and test results

## Symptoms

expected: Ordinary discussion and meta-questions addressed to OpenReview should be ignored unless they are direct actionable requests within the bounded freeform model.
actual: Some addressed comments like "OpenReview, can you explain why the security review already passed?" are misparsed as actionable intents.
errors: false-positive interaction intent parsing for explanatory/meta questions
reproduction: Send a PR comment directly addressing OpenReview with a question about prior review outcome; parser should ignore but currently may classify as actionable.
started: remaining edge after prior Task 2 parser work and review feedback

## Eliminated

## Evidence

- timestamp: 2026-04-04T11:30:40+05:30
  checked: src/github/command-handler.ts
  found: parsePullRequestCommentIntent only parses freeform when directly addressed to OpenReview, but matchesRequestedIntent accepts broad request forms like "can you explain..." and "would you review ... security".
  implication: Direct address gating exists, but actionable-request gating is too weak.

- timestamp: 2026-04-04T11:30:52+05:30
  checked: src/github/command-handler.ts
  found: The parser has narrow meta-question exclusions for explain/summarize only when followed by "whether|if", and for security only when matching "review whether|if".
  implication: Other interrogative clauses like "why" and "how" still pass the positive intent regexes.

- timestamp: 2026-04-04T11:31:03+05:30
  checked: tests/github/command-handler.test.ts and webhook/integration tests
  found: Existing coverage already blocks many ordinary discussions and some meta-questions, but it does not cover addressed explain-why or security-review-how variants.
  implication: The remaining false positives are a class boundary gap in tests, not just an unverified single string.

- timestamp: 2026-04-04T11:34:20+05:30
  checked: tests/github/command-handler.test.ts, tests/github/webhook-handler.test.ts, tests/integration/m005-s02-pr-comment-interaction.test.ts
  found: Added new failing tests for two boundary classes: explain-why questions about prior status and review-how questions about prior outcome, plus webhook/integration ignore expectations.
  implication: We now have TDD coverage aimed at the broader meta-question class before touching production code.

- timestamp: 2026-04-04T11:36:30+05:30
  checked: targeted Wave 2 test run
  found: The parser currently returns `explain` for "OpenReview, can you explain why the security review already passed?" and `security` for "OpenReview, would you review how security passed?"; webhook/integration then try to schedule reviews instead of ignoring the comments.
  implication: The misclassification starts in parsePullRequestCommentIntent and propagates cleanly downstream; fixing parser grammar should fix all observed failures.

- timestamp: 2026-04-04T11:39:05+05:30
  checked: src/github/command-handler.ts
  found: Replaced the exception-based approach with tighter positive grammar: explain/summarize now reject interrogative tails (`whether|if|why|how`), and security now only matches explicit security-review requests such as `security review` or `review ... for security`.
  implication: The parser now models bounded actionable requests directly instead of relying on ad hoc exclusions.

- timestamp: 2026-04-04T11:40:24+05:30
  checked: targeted Wave 2 test run after parser change
  found: `tests/github/command-handler.test.ts`, `tests/github/webhook-handler.test.ts`, and `tests/integration/m005-s02-pr-comment-interaction.test.ts` all passed (73 tests total).
  implication: The parser fix resolves the false positives and preserves the intended parser/plumbing behavior in the scoped wave.

## Resolution

root_cause: The parser design used broad positive regexes for addressed requests (`can you explain...`, `would you review ... security`) and then tried to carve out a few non-actionable cases with narrow negative checks. That allowed explanatory/meta questions about prior review outcomes using unblocked interrogative tails like `why` and `how` to be classified as actionable intents.
fix: Tightened freeform intent parsing to accept only bounded actionable request grammar instead of broad verb-led matches with ad hoc meta-question exclusions. Explain/summarize requests no longer match interrogative tails like `why`/`how`/`if`/`whether`, and security now only matches explicit security-review request forms.
verification: Targeted Wave 2 suite passed: `npm test -- tests/github/command-handler.test.ts tests/github/webhook-handler.test.ts tests/integration/m005-s02-pr-comment-interaction.test.ts` → 3 files passed, 73 tests passed.
files_changed:
  - src/github/command-handler.ts
  - tests/github/command-handler.test.ts
  - tests/github/webhook-handler.test.ts
  - tests/integration/m005-s02-pr-comment-interaction.test.ts
