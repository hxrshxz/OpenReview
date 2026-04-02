---
estimated_steps: 5
estimated_files: 6
---

# T02: Implement repo config loading and policy-aware review shaping

**Slice:** S02 — Inline findings, commands, and repo controls
**Milestone:** M001

## Description

Make review behavior repo-aware. This task adds the first repo config schema, loads it through the GitHub installation client, and shapes the canonical review request and prompt with instructions, path controls, trigger behavior, and practical limits.

## Steps

1. Add `src/config/repo-config.ts` with the first S02 schema and stable validation errors.
2. Add `src/github/repo-config.ts` to fetch repo config content through the installation-scoped GitHub client.
3. Extend the canonical review request/contracts with effective review-policy metadata needed by GitHub and later CLI flows.
4. Update `src/github/review-request.ts` to apply repo instructions/path filters/limits before provider execution.
5. Update `src/review/prompt.ts` and related tests so repo guidance visibly shapes model input.

## Must-Haves

- [ ] Repo config is parsed and validated with stable error behavior.
- [ ] Effective repo policy shapes the canonical review request before prompt construction/provider execution.

## Verification

- `npm test -- tests/config/repo-config.test.ts tests/integration/s02-inline-review-flow.test.ts`
- Confirm the request/prompt visible to tests reflects repo instructions and path controls.

## Observability Impact

- Signals added/changed: explicit repo-config validation and effective policy metadata on review requests/runs.
- How a future agent inspects this: targeted config/integration tests plus any persisted request snapshot in `review_runs`.
- Failure state exposed: invalid repo config or over-broad path scope becomes a visible validation/degraded state rather than a silent no-op.

## Inputs

- S02 contract tests from T01.
- `src/github/app-client.ts`, `src/github/review-request.ts`, and `src/review/prompt.ts` from S01.

## Expected Output

- `src/config/repo-config.ts`, `src/github/repo-config.ts`, and updated request/prompt shaping code.
- Green repo-config tests and policy-aware integration assertions.