# M003: Provider Breadth & Deployment — Context

**Gathered:** 2026-04-02
**Status:** Ready for planning

## Project Description

This milestone turns OpenReview’s provider-flexibility promise and hybrid OSS posture into a hardened product reality. It expands beyond the initial OpenRouter-first path, improves adapter coverage, and makes deployment/self-hosting more repeatable and supportable.

## Why This Milestone

The user explicitly wants broad provider support and an open-source product shape inspired by OpenCode’s flexibility. After the first review loop is proven and made trustworthy, OpenReview must broaden provider choice and make self-hosting/deployment credible enough that the open-source positioning is real rather than marketing.

## User-Visible Outcome

### When this milestone is complete, the user can:

- run OpenReview through more than one provider path with clearer adapter/config ergonomics
- deploy or self-host OpenReview with a supported packaging path that is easier to install, configure, and operate

### Entry point / environment

- Entry point: GitHub App, hosted/self-hosted review service, CLI, packaging/deployment surface
- Environment: production-like service environment, self-hosted deployment target, local CLI environment
- Live dependencies involved: provider APIs, GitHub App/webhooks, deployment/runtime environment, secrets/configuration systems

## Completion Class

- Contract complete means: provider adapters, config contracts, deployment packaging, and operational interfaces are implemented with stable verification
- Integration complete means: OpenReview can execute real reviews through multiple provider paths and still publish results through the same GitHub/CLI surfaces
- Operational complete means: supported deployment paths can be installed, configured, restarted, and upgraded with observable status and diagnostics

## Final Integrated Acceptance

To call this milestone complete, we must prove:

- the same review workflow can run successfully through multiple provider configurations without changing product behavior contracts
- a fresh self-host deployment can be installed and configured with documented steps and complete at least one real review run
- provider-specific failures remain observable and debuggable without breaking the core GitHub/CLI user loop

## Risks and Unknowns

- Different providers may require adapter-specific handling for auth, streaming, limits, or model behavior
- Packaging and self-host ergonomics can consume large scope if not tightly bounded
- Broader provider support can accidentally leak provider quirks into the shared review contract

## Existing Codebase / Prior Art

- `M001` and `M002` outputs — stable review contracts and trusted workflows must remain intact while providers and packaging expand
- `https://github.com/opencode-ai/opencode` — reference for broad provider/config ergonomics and BYOK posture
- OpenRouter-first path from `M001` — baseline adapter and config shape to generalize from

> See `.gsd/DECISIONS.md` for all architectural and pattern decisions — it is an append-only register; read it during planning, append to it during execution.

## Relevant Requirements

- R004 — preserve BYOK credentials as provider support expands
- R005 — broaden the provider abstraction beyond the initial proof path
- R010 — make the hybrid OSS/self-host posture operationally real
- R021 — add broader native provider adapters

## Scope

### In Scope

- additional provider adapters beyond the initial OpenRouter-first path
- provider capability/config normalization where practical
- packaging and deployment ergonomics for self-hosting
- stronger operational diagnostics for provider and deployment issues
- documentation and verification for supported deploy/install paths

### Out of Scope / Non-Goals

- dashboard/admin product work
- deep repo indexing/memory
- non-GitHub host expansion unless explicitly re-prioritized
- turning OpenReview into a general coding agent

## Technical Constraints

- Provider diversity must not fork the core review engine into provider-specific products
- Self-host improvements should produce one or more clearly supported paths, not a vague matrix of half-supported setups
- Secrets handling must stay compatible with BYOK and not leak credentials in logs or diagnostics

## Integration Points

- provider APIs and SDKs — auth, request formatting, limits, retries, and result normalization
- deployment/runtime platform — packaging, startup, readiness, and upgrades
- GitHub App + CLI surfaces — unchanged external user loop despite internal adapter diversity
- config and secret loading — provider-specific configuration without losing a coherent product shape

## Open Questions

- Which providers should be first after OpenRouter? — likely a mix of OpenAI-compatible and selected native adapters, but this should be prioritized from real demand
- What deployment targets are officially supported? — needs a deliberate support boundary instead of accidental sprawl
- How much provider-specific tuning belongs in config vs adapter defaults? — still open
