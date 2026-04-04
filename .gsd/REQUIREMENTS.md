# Requirements

This file is the explicit capability and coverage contract for the project.

Use it to track what is actively in scope, what has been validated by completed work, what is intentionally deferred, and what is explicitly out of scope.

Guidelines:
- Keep requirements capability-oriented, not a giant feature wishlist.
- Requirements should be atomic, testable, and stated in plain language.
- Every **Active** requirement should be mapped to a slice, deferred, blocked with reason, or moved out of scope.
- Each requirement should have one accountable primary owner and may have supporting slices.
- Research may suggest requirements, but research does not silently make them binding.
- Validation means the requirement was actually proven by completed work and verification, not just discussed.

## Active

### R001 — GitHub App repository connection
- Class: integration
- Status: active
- Description: Users can install OpenReview as a GitHub App on a repository and allow it to receive pull request review events with repo-scoped permissions.
- Why it matters: The product’s primary hosted review loop depends on a low-friction GitHub-native installation path.
- Source: user
- Primary owning slice: M001/S01
- Supporting slices: M001/S04
- Validation: mapped
- Notes: GitHub Apps are preferred over OAuth apps for this repo automation shape and align with the desired CodeRabbit-style install flow.

### R002 — Hosted PR review execution
- Class: primary-user-loop
- Status: active
- Description: A hosted OpenReview backend can receive GitHub events, fetch PR context, execute a model-backed review, and publish results back to GitHub.
- Why it matters: Without a working hosted review loop, OpenReview is not the product the user described.
- Source: user
- Primary owning slice: M001/S01
- Supporting slices: M001/S04
- Validation: mapped
- Notes: This is the backbone of the repo-connected product experience.

### R003 — Local diff review CLI
- Class: primary-user-loop
- Status: active
- Description: Developers can review staged changes, working-tree diffs, and branch diffs locally from a CLI before or alongside PR review.
- Why it matters: The user wants OpenReview to work both as a repository-connected reviewer and as a local pre-PR workflow.
- Source: user
- Primary owning slice: M001/S03
- Supporting slices: none
- Validation: mapped
- Notes: The local CLI should reuse the same review engine rather than become a separate product path.

### R004 — Bring-your-own-provider credentials
- Class: launchability
- Status: active
- Description: Users can supply and manage their own model/API credentials for OpenReview instead of depending on platform-hosted model keys.
- Why it matters: BYOK is the fastest path to broad model support and matches the OpenCode-style flexibility the user wants.
- Source: user
- Primary owning slice: M001/S01
- Supporting slices: M003/S01, M003/S02
- Validation: mapped
- Notes: The first version should avoid forcing OpenReview to own billing for every provider.

### R005 — OpenRouter-first provider abstraction
- Class: differentiator
- Status: active
- Description: OpenReview starts with OpenRouter-first model execution but is architected so additional providers can plug in without redesigning the review engine.
- Why it matters: Provider flexibility is part of the product identity, even if only one path is proven first.
- Source: user
- Primary owning slice: M001/S01
- Supporting slices: M003/S01, M003/S02
- Validation: mapped
- Notes: OpenRouter is the first proven path; broader adapter coverage follows later.

### R006 — Actionable review output
- Class: primary-user-loop
- Status: active
- Description: OpenReview focuses on actionable bug/risk findings and publishes inline review comments plus a PR-level summary.
- Why it matters: The product should feel like a serious reviewer, not a noisy style bot or a generic chat summary.
- Source: user
- Primary owning slice: M001/S02
- Supporting slices: M002 (provisional)
- Validation: mapped
- Notes: The first contract is correctness/risk-first, with richer review depth added later.

### R007 — Automatic, manual, and command-based review triggers
- Class: primary-user-loop
- Status: active
- Description: Reviews can run automatically on PR open/update, manually on demand, and through basic PR comment commands.
- Why it matters: The expected review-bot experience is hands-off by default but still interactive when the user asks for follow-up.
- Source: user
- Primary owning slice: M001/S02
- Supporting slices: M002 (provisional)
- Validation: mapped
- Notes: Manual and command-driven reruns are part of the first real workflow, not a later nice-to-have.

### R008 — Repo instructions and basic review controls
- Class: continuity
- Status: active
- Description: Repositories can define instructions and basic controls such as path scope, trigger behavior, and practical review limits that shape both GitHub and CLI reviews.
- Why it matters: Trustworthy reviews require project-specific guidance and simple policy controls before deep indexing exists.
- Source: user
- Primary owning slice: M001/S02
- Supporting slices: M002 (provisional)
- Validation: mapped
- Notes: This is the first stage of repo understanding.

### R009 — Visible failure and partial-failure reporting
- Class: failure-visibility
- Status: active
- Description: If a review succeeds, fails, or only partially completes, GitHub shows that state through checks and summary reporting.
- Why it matters: Users must be able to trust and debug the system without reading backend logs.
- Source: user
- Primary owning slice: M001/S04
- Supporting slices: M002 (provisional)
- Validation: mapped
- Notes: Failure visibility is part of the product contract, not just an implementation concern.

### R010 — Hybrid OSS and self-host posture
- Class: launchability
- Status: active
- Description: OpenReview ships as an open-source core with a real self-hostable path while preserving the option for a managed hosted offering.
- Why it matters: This keeps the project aligned with the desired open-source identity while not blocking a lower-friction managed experience.
- Source: user
- Primary owning slice: M001/S04
- Supporting slices: M003/S03, M003/S04
- Validation: mapped
- Notes: M001 must prove a minimal self-hostable path; M003 hardens packaging and deployment ergonomics.

## Validated

### R020 — Deep repository memory and indexing
- Class: differentiator
- Status: validated
- Description: OpenReview builds deeper repo memory, indexing, and convention learning beyond repo config and focused file context.
- Why it matters: This can materially improve review quality and repo-specific understanding later.
- Source: user
- Primary owning slice: M004/S01
- Supporting slices: M004/S02
- Validation: `npm test -- tests/review/review-memory.test.ts tests/review/review-memory-retrieval.test.ts tests/integration/m004-s02-memory-usefulness.test.ts`, `npm run verify:m004-s02`
- Notes: M004 proved a bounded review-context memory artifact plus deterministic retrieval/usefulness behavior.

### R021 — Broad native provider adapters
- Class: integration
- Status: validated
- Description: OpenReview adds broader first-party/native adapters for multiple providers beyond the OpenRouter-first path.
- Why it matters: Multi-provider reach is part of the long-term vision and will matter for users with strong provider preferences.
- Source: user
- Primary owning slice: M003/S02
- Supporting slices: M003/S01
- Validation: `npm test -- tests/config/provider-config.test.ts tests/review/provider-factory.test.ts tests/review/anthropic-provider.test.ts tests/integration/m003-s02-anthropic-provider.test.ts`, `npm run verify:m003-s02`
- Notes: M003/S02 proved Anthropic as the first native provider while preserving canonical review/publication behavior.

### R022 — Web dashboard and admin console
- Class: admin/support
- Status: validated
- Description: OpenReview provides a web surface for configuration, history, or administration.
- Why it matters: This can improve discoverability and management, especially as the product grows.
- Source: inferred
- Primary owning slice: M004/S03
- Supporting slices: M004/S04
- Validation: `npm test -- tests/integration/m004-s03-admin-dashboard.test.ts tests/integration/m004-s04-expansion-assembly.test.ts`, `npm run verify:m004-s03`, `npm run verify:m004-s04`
- Notes: M004 added a read-only shared-runtime admin dashboard and proved it in the final assembled product loop.

## Deferred

### R023 — Multi-host code review support
- Class: integration
- Status: deferred
- Description: OpenReview supports repository hosts beyond GitHub.
- Why it matters: Broader host coverage may matter later for expansion.
- Source: inferred
- Primary owning slice: M004 (provisional)
- Supporting slices: none
- Validation: unmapped
- Notes: GitHub-only focus reduces early integration complexity.

### R024 — Advanced autofix and code-mod workflows
- Class: differentiator
- Status: deferred
- Description: OpenReview can propose or apply code changes such as autofixes, test generation, or merge-conflict assistance.
- Why it matters: These are useful adjacent capabilities in the product category.
- Source: research
- Primary owning slice: M004 (provisional)
- Supporting slices: none
- Validation: unmapped
- Notes: Deferred until the review loop is trusted and stable.

### R025 — IDE review surfaces
- Class: primary-user-loop
- Status: deferred
- Description: OpenReview exposes in-editor review workflows in addition to GitHub and CLI.
- Why it matters: IDE presence can deepen adoption later.
- Source: research
- Primary owning slice: M004 (provisional)
- Supporting slices: none
- Validation: unmapped
- Notes: Not required for the initial product contract.

## Out of Scope

### R030 — General-purpose coding-agent parity
- Class: anti-feature
- Status: out-of-scope
- Description: OpenReview will not try to become a general coding/chat agent with broad OpenCode parity in the initial plan.
- Why it matters: This prevents scope drift away from the core review product.
- Source: inferred
- Primary owning slice: none
- Supporting slices: none
- Validation: n/a
- Notes: OpenCode is a reference for provider patterns, not the product boundary.

### R031 — First-plan enterprise governance suite
- Class: constraint
- Status: out-of-scope
- Description: The initial plan does not include enterprise governance, compliance, billing, or large-organization policy systems.
- Why it matters: This prevents the roadmap from being pulled into enterprise-heavy scope before the core product exists.
- Source: inferred
- Primary owning slice: none
- Supporting slices: none
- Validation: n/a
- Notes: Basic limits and repo controls stay in scope; enterprise management does not.

## Traceability

| ID | Class | Status | Primary owner | Supporting | Proof |
|---|---|---|---|---|---|
| R001 | integration | active | M001/S01 | M001/S04 | mapped |
| R002 | primary-user-loop | active | M001/S01 | M001/S04 | mapped |
| R003 | primary-user-loop | active | M001/S03 | none | mapped |
| R004 | launchability | active | M001/S01 | M003/S01, M003/S02 | mapped |
| R005 | differentiator | active | M001/S01 | M003/S01, M003/S02 | mapped |
| R006 | primary-user-loop | active | M001/S02 | M002 (provisional) | mapped |
| R007 | primary-user-loop | active | M001/S02 | M002 (provisional) | mapped |
| R008 | continuity | active | M001/S02 | M002 (provisional) | mapped |
| R009 | failure-visibility | active | M001/S04 | M002 (provisional) | mapped |
| R010 | launchability | active | M001/S04 | M003/S03, M003/S04 | mapped |
| R020 | differentiator | validated | M004/S01 | M004/S02 | `npm run verify:m004-s02` |
| R021 | integration | validated | M003/S02 | M003/S01 | `npm run verify:m003-s02` |
| R022 | admin/support | validated | M004/S03 | M004/S04 | `npm run verify:m004-s04` |
| R023 | integration | deferred | M004 (provisional) | none | unmapped |
| R024 | differentiator | deferred | M004 (provisional) | none | unmapped |
| R025 | primary-user-loop | deferred | M004 (provisional) | none | unmapped |
| R030 | anti-feature | out-of-scope | none | none | n/a |
| R031 | constraint | out-of-scope | none | none | n/a |

## Coverage Summary

- Active requirements: 10
- Mapped to slices: 10
- Validated: 3
- Unmapped active requirements: 0
