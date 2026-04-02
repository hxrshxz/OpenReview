# Project

## What This Is

OpenReview is a greenfield open-source AI code review product for GitHub pull requests and local diffs. It is intended to feel like a low-friction CodeRabbit-style reviewer while keeping OpenCode-like provider flexibility: users bring their own model credentials, connect the system to GitHub, and receive actionable review feedback through the provider they choose.

## Core Value

Give solo developers and OSS maintainers a low-friction AI reviewer that can connect to GitHub, understand repo instructions, and produce useful bug/risk feedback using the model/provider they choose.

## Current State

S01 and S02 of M001 are now implemented locally. The repo contains a working Fastify/TypeScript backend with raw-body-safe webhook intake, canonical review contracts, an OpenRouter-backed review engine, SQLite-backed delivery/run/publication persistence, stable GitHub summary/check publication, diff-mapped inline finding publication, repo-aware review shaping from `.openreview.yml`, PR command-triggered reruns, structured run logs, fixture-replay verification for S01/S02, and documented sandbox UAT paths for both slices. The remaining M001 work is S03–S04: local CLI parity and self-host/final integration proof.

## Architecture / Key Patterns

- GitHub App + hosted backend is the primary repo-connected product surface.
- A shared review engine is reused by both the GitHub flow and the local CLI flow.
- Provider configuration is BYOK and starts OpenRouter-first, with a provider abstraction for broader support later.
- Repo-level instructions, path controls, and basic limits come before deep indexing/memory.
- Review failures must be visible in GitHub via checks and summary reporting, not hidden in logs.
- The product posture is hybrid: an OSS core with a real self-hostable path while leaving room for a managed offering.

## Capability Contract

See `.gsd/REQUIREMENTS.md` for the explicit capability contract, requirement status, and coverage mapping.

## Milestone Sequence

- [ ] M001: Review Core — deliver the first deployable GitHub App + hosted review loop, local CLI review path, OpenRouter-first execution, repo config, failure visibility, and a minimal self-hostable path.
- [ ] M002: Review Intelligence & Workflow — improve trust, comment lifecycle, repo-aware controls, and interactive PR review workflows.
- [ ] M003: Provider Breadth & Deployment — expand provider support and harden packaging, self-hosting, and operational ergonomics.
- [ ] M004: Product Expansion — add deeper repo memory/indexing, broader integrations, and richer product surfaces.
