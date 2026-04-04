# M003: Provider Breadth & Deployment

**Vision:** Expand OpenReview from an OpenRouter-first proof into a multi-provider, self-host-credible product by normalizing provider selection, adding broader adapter coverage, and hardening packaging and operational diagnostics.

## Success Criteria

- A maintainer can run the same GitHub App and local CLI review workflow through OpenRouter, one OpenAI-compatible provider path, and one native provider path without changing the review contract or publication behavior.
- A self-host operator can install OpenReview through one clearly supported containerized path, configure BYOK credentials for the chosen provider, and inspect health, readiness, and persisted run state without reading source code.
- Provider-specific config errors, request failures, and degraded model output remain visible through canonical diagnostics in GitHub, CLI output, and local inspection surfaces without leaking secrets.

## Key Risks / Unknowns

- Provider diversity can leak auth, transport, and response-shape quirks into the shared review engine if adapter boundaries are not tightened early.
- Environment and deployment configuration can sprawl into provider-specific snowflakes unless one normalized config contract is established before packaging work.
- The existing self-host path is real but thin; if install, restart, or upgrade behavior is not hardened, the OSS/self-host promise remains fragile.

## Proof Strategy

- Provider-boundary drift risk → retire in S01 by proving OpenReview can select between OpenRouter and an OpenAI-compatible adapter through one normalized provider factory used by both server and CLI runtimes.
- Native adapter and diagnostics risk → retire in S02 by proving at least one non-OpenAI-compatible native provider path runs through the same review/publication contract with canonical redacted diagnostics.
- Deployment credibility risk → retire in S03 by proving one supported self-host/container path has explicit health/readiness/config inspection surfaces and repeatable install docs.
- Final assembly risk → retire in S04 by proving a fresh self-host deployment can execute the full review loop through multiple provider configs while preserving inspection and failure-visibility guarantees.

## Verification Classes

- Contract verification: provider-config parsing tests, adapter contract tests, fixture-based verify scripts, and artifact checks for deployment/config docs.
- Integration verification: composed GitHub webhook + review runtime + CLI flows executed through multiple provider adapters.
- Operational verification: container build/start, readiness/health/config inspection, persisted SQLite state, restart behavior, and secret-safe diagnostics.
- UAT / human verification: manual self-host proof that configures more than one provider path and confirms GitHub/CLI-visible behavior remains coherent.

## Milestone Definition of Done

This milestone is complete only when all are true:

- all slice deliverables are complete
- provider selection, adapter breadth, deployment packaging, and diagnostics are actually wired into the real GitHub and CLI entrypoints
- the supported self-host/container entrypoint exists and is exercised through installation and restart flows
- success criteria are re-checked against live behavior, not just local fixtures
- final integrated acceptance scenarios for multi-provider self-host operation pass

## Requirement Coverage

- Covers: R004, R005, R010, R021
- Partially covers: none
- Leaves for later: R020, R022, R023, R024, R025
- Orphan risks: none

## Slices

- [x] **S01: Provider selection and normalized adapter contract** `risk:high` `depends:[]`
  > After this: the hosted runtime and local CLI can switch between OpenRouter and an OpenAI-compatible provider path through one provider-selection contract with inspectable diagnostics.

- [x] **S02: Native provider adapters and failure normalization** `risk:medium` `depends:[S01]`
  > After this: the same review workflow can run through at least one native non-OpenAI-compatible provider adapter while keeping canonical outcomes, redacted failures, and stable publication behavior.

- [x] **S03: Self-host packaging and operational ergonomics** `risk:medium` `depends:[S01]`
  > After this: one supported containerized self-host path can be installed, configured, restarted, and inspected with clear readiness, health, and runtime-state surfaces.

- [x] **S04: Final multi-provider deployment proof** `risk:medium` `depends:[S02,S03]`
  > After this: a fresh self-host deployment can complete end-to-end review runs through multiple provider configs and prove the assembled M003 system with one milestone verify path and one truthful UAT flow.

## Boundary Map

### S01 → S02

Produces:
- normalized provider-selection contract shared by `src/http/server.ts` and `src/cli/main.ts`
- provider factory/registry boundary that returns a `ReviewProvider` without runtime-specific branching elsewhere
- adapter diagnostics conventions for provider name, model, request failure, degraded output, and redaction behavior
- one OpenAI-compatible transport/parser implementation reusable for provider-profile expansion

Consumes:
- M001/M002 shared review engine, publication flow, and inspection surfaces

### S01 → S03

Produces:
- stable provider env/config contract for self-host packaging and docs
- runtime/provider metadata that health/readiness/config inspection surfaces can expose safely

Consumes:
- M001 self-host Docker/build path and `/healthz` baseline

### S02 → S04

Produces:
- at least one native provider adapter wired through the shared runtime path
- provider-specific failure normalization and verification fixtures for multiple adapters

Consumes from S01:
- provider factory and normalized config contract
- shared review/publication/runtime wiring

### S03 → S04

Produces:
- supported containerized install/start/restart path
- readiness/config inspection surfaces and deployment docs
- operational verify script coverage for packaging/runtime behavior

Consumes from S01:
- stable provider config contract

Consumes from M001/M002:
- existing health endpoint, run inspection, persistence, and review publication surfaces
