---
estimated_steps: 5
estimated_files: 6
---

# T04: Handle PR commands, compose reruns, and prove the slice

**Slice:** S02 — Inline findings, commands, and repo controls
**Milestone:** M001

## Description

Complete S02 by making the review loop interactive. This task adds a minimal PR command parser/handler, routes command-triggered reruns through the shared orchestration path, and proves the slice with composed fixture replay plus a manual sandbox UAT path.

## Steps

1. Add `src/github/command-handler.ts` for a minimal supported command set and stable unsupported-command behavior.
2. Extend the runtime/webhook orchestration to handle PR comment commands as rerun triggers without forking the review flow.
3. Add trigger metadata and any needed policy/focus controls so reruns remain inspectable.
4. Add `scripts/verify-s02.ts` to replay both PR and PR-comment fixtures through the composed runtime.
5. Document `docs/uat/s02-inline-findings-commands-controls.md` with the sandbox proof path.

## Must-Haves

- [ ] Basic PR comment commands trigger the shared review flow without duplicating stable summary/check surfaces.
- [ ] The slice has truthful automated and manual proof for repo-aware inline review plus command-triggered reruns.

## Verification

- `npm test -- tests/github/command-handler.test.ts tests/integration/s02-inline-review-flow.test.ts && npm run verify:s02`
- Confirm command-triggered reruns and stable publication reuse are both asserted.

## Observability Impact

- Signals added/changed: trigger source metadata, command parse/ignore diagnostics, and rerun publication events.
- How a future agent inspects this: verify script output, persisted run metadata, and GitHub-visible rerun behavior.
- Failure state exposed: invalid or unsupported commands become explicit inspectable states instead of silent ignores.

## Inputs

- T02/T03 repo-policy and inline publication behavior.
- S01 composed runtime and inspection surfaces.

## Expected Output

- `src/github/command-handler.ts`, composed runtime updates, `scripts/verify-s02.ts`, and the S02 UAT doc.