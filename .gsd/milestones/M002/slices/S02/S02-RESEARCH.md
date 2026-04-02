# S02 Research — Focused commands and effective repo controls

**Milestone:** M002  
**Slice:** S02 — Focused commands and effective repo controls  
**Date:** 2026-04-02  
**Status:** Complete

## Slice goal

Deepen the interactive PR workflow so maintainers can issue focused commands that change review scope through the same runtime path, while effective repo controls remain explicit and inspectable.

## Executive recommendation

Build S02 around **effective policy transparency**.

The command path already exists from M001/S02, but it currently only supports a narrow path override and does not make policy precedence or effective scope especially visible. This slice should therefore:

- define how command-scoped overrides combine with repo config
- persist or render the effective scope clearly enough for a future agent/user to inspect
- prove focused reruns through the same lifecycle-stable runtime path from M002/S01

## Key findings

- `src/github/command-handler.ts`, `src/github/review-request.ts`, and `src/http/server.ts` are the main seams.
- The existing command path already reuses the shared runner; S02 should refine policy precedence rather than create a new command engine.
- The biggest missing piece is inspectability: what exact policy/scope was in effect for a given rerun?
- The slice should keep the command surface intentionally small and visible.

## Existing code and patterns

- `src/github/command-handler.ts` — current command parser.
- `src/github/review-request.ts` — current repo-policy loading and path-scope merge point.
- `src/http/server.ts` — current structured logs and trigger-source emission.
- `src/storage/sqlite.ts` — persisted request snapshots already include `reviewPolicy`.

## Constraints

- Preserve the one shared rerun path from M001/S02.
- Keep repo-policy precedence explicit and inspectable.
- Do not widen the command surface unnecessarily before the trust proof slice.

## Common pitfalls

- Letting command overrides silently replace repo config without leaving an inspectable record.
- Adding too many command forms before precedence and diagnostics are stable.
- Rendering focused reruns unclearly in GitHub-visible or local inspection surfaces.

## Open risks

- Policy precedence can become confusing if command-scoped filters conflict with repo include/exclude rules.
- Focused reruns may create user confusion if the effective scope is not visible in the summary/check output.

## Sources

- Current M002/S01 lifecycle implementation, command/repo-policy/runtime code, and parallel S02 research pass executed on 2026-04-02.
