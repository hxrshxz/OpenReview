# S02 Research — Memory-backed review usefulness proof

**Milestone:** M004  
**Slice:** S02 — Memory-backed review usefulness proof  
**Date:** 2026-04-03  
**Status:** Complete

## Slice goal

Prove that the bounded repo-memory foundation from S01 changes review behavior in a deterministic, inspectable way instead of just adding more prompt text.

## Executive recommendation

Add a **deterministic retrieval layer** on top of S01 memory and prove usefulness with a provider stub that only changes output when the correct memory source is selected.

This avoids subjective “better review quality” claims and turns S02 into a hard proof about behavior: if the selector hits the right memory source, the provider stub returns the expected finding; if it misses or is stale, the output does not change and the diagnostics explain why.

## Key findings

- `ReviewRequest.memoryContext` from S01 is already the right persistence seam; S02 should enrich it with retrieval diagnostics rather than invent a second artifact.
- `buildGitHubReviewRequest`, `buildLocalReviewRequest`, and `buildReviewPrompt` are again the key seams: selection should happen before prompt construction and be stored on the request.
- CLI inspectability is best handled by extending `inspect:memory` and local output rendering, not by creating another standalone debug subsystem.
- A stale path can be proven cleanly in unit tests by applying retrieval against a mismatched `activeHeadSha` even though normal builders regenerate memory from the current head.

## Existing code and patterns

- `src/review/review-memory.ts` — current bounded memory builder and source list from S01.
- `src/github/review-request.ts` and `src/cli/local-review-request.ts` — request-build seams where selection diagnostics should be attached.
- `src/review/prompt.ts` — current prompt section that should consume only selected bounded memory, not the full memory blob.
- `scripts/inspect-memory.ts` and `scripts/verify-m004-s01.ts` — inspection/proof surfaces to extend.
- `tests/support/git-fixture.ts` — fixture repo already contains an architecture note suitable for deterministic usefulness proof.

## Constraints

- Keep retrieval bounded and deterministic.
- Do not depend on subjective model quality or prompt luck for usefulness proof.
- Miss or stale retrieval must remain non-fatal and inspectable.
- Selection must respect the existing review context rather than bypass repo policy/path shaping.

## Common pitfalls

- Dumping all memory into the prompt and calling that “retrieval.”
- Encoding usefulness proof in vague summary text instead of deterministic behavior change.
- Hiding selection state only in prompt text rather than persisting it on the canonical request artifact.
- Forgetting a real miss/stale path and only proving the happy case.

## Open risks

- If token overlap heuristics are too naive, the wrong memory source can win ties; stable tie-breaking and bounded candidate order are essential.
- If CLI retrieval diagnostics are only available through inspect scripts, the direct local user loop may still feel opaque.

## Sources

- Current M004/S01 implementation plus parallel scout/worker subagent passes run on 2026-04-03.
