# Security Scanning Upgrades Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Upgrade OpenReview's security scanning bundle from raw diff regexes plus OSV-only changed-file checks into a staged, deterministic security pipeline with richer finding states, suppression handling, dependency inventory correlation, reachability-aware prioritization, and optional late-stage triage for ambiguous cases.

**Architecture:** Keep the current entry points in `src/security/secret-scanner.ts`, `src/security/dependency-scanner.ts`, and `src/review/review-pipeline.ts`, but split the new logic into small helpers that can be adopted one layer at a time. Preserve today's scanners as explicit fallbacks at every phase: deterministic detection first, validation and evidence enrichment second, and any LLM-based explanation or triage only for uncertain generic leftovers.

**Tech Stack:** TypeScript ESM, Vitest, better-sqlite3, existing review contracts and SQLite-backed state store, HTTP-backed advisory and verification clients where already supported.

---

## Codebase Assessment

This area is **transitional but disciplined**.

- The current implementation is small and direct: `src/security/secret-scanner.ts` scans added diff lines with hardcoded regexes and false-positive markers, and `src/security/dependency-scanner.ts` parses a narrow set of files before querying OSV.
- Scanner results are merged in `src/review/review-pipeline.ts`, but the current contracts in `src/review/contracts.ts` do not model validation state, suppression state, reachability, remediation, or evidence.
- Security coverage exists, but it is concentrated inside `tests/integration/m006-s02-indexing-security.test.ts`; this upgrade should keep that integration proof while splitting new unit coverage into focused test files.

## Current Implementation Baseline

Read these files before implementing any task:

- `src/security/secret-scanner.ts`
- `src/security/dependency-scanner.ts`
- `src/review/review-pipeline.ts`
- `src/review/contracts.ts`
- `src/storage/schema.ts`
- `src/storage/store.ts`
- `src/storage/sqlite.ts`
- `tests/integration/m006-s02-indexing-security.test.ts`
- `tests/review/feedback-learning.test.ts`
- `package.json`

These existing tests are the best anchors for new coverage:

- `tests/integration/m006-s02-indexing-security.test.ts`
- `tests/review/feedback-learning.test.ts`
- `tests/review/review-engine.test.ts`

## Design Constraints For This Upgrade

- Keep the rollout incremental. Do not jump straight from today's simple scanners to a fully externalized platform.
- Deterministic scanners stay primary. Provider-specific rules, structural validation, context filters, and evidence should land before any LLM triage.
- Preserve best-effort behavior in `src/review/review-pipeline.ts`: scanner failures must degrade to partial results instead of breaking review generation.
- Keep OSV as a first-class advisory source, but do not bake in OSV-only data shapes as the permanent dependency model.
- Prefer OSS-first building blocks and patterns already proven in TruffleHog, Gitleaks, Semgrep Secrets, GitHub Secret Scanning, detect-secrets, OSV-Scanner, Dependabot, Trivy/Grype, Semgrep Supply Chain, and Socket-inspired heuristics.
- Add persistence only when it supports concrete behavior now: suppressions, baselines, and durable finding states. Do not pre-create speculative tables.

## Target Finding States

Add explicit state fields instead of encoding everything in title/body text.

### Secret findings

- `detectionKind`: `provider` | `generic`
- `validationState`: `unvalidated` | `valid` | `invalid` | `unknown` | `not_supported` | `error`
- `suppressionState`: `active` | `suppressed` | `baselined`
- `evidenceState`: `raw_match` | `structurally_validated` | `context_filtered` | `actively_verified`

### Dependency findings

- `advisoryState`: `matched` | `withdrawn` | `unknown`
- `reachabilityState`: `reachable` | `unreachable` | `unknown`
- `exploitabilityState`: `known_exploited` | `high_risk` | `normal` | `unknown`
- `fixState`: `fix_available` | `no_fix` | `upgrade_blocked` | `unknown`
- `maliciousPackageState`: `suspected` | `not_suspected` | `unknown`
- `vexState`: `affected` | `not_affected` | `fixed` | `under_investigation` | `unknown`
- `suppressionState`: `active` | `suppressed` | `baselined`

## Fallback Behavior To Preserve

- If secret structural validation cannot run, keep the deterministic finding and mark `validationState: 'unvalidated'` or `unknown`; do not drop it silently.
- If active secret verification times out or is unsupported, keep the finding and record `validationState: 'error'` or `not_supported`.
- If dependency inventory extraction cannot parse a lockfile, fall back to today's changed-file parsing and OSV lookup path instead of failing the scan.
- If secondary advisory sources are unavailable, continue with normalized OSV results.
- If reachability data is unavailable, report `reachabilityState: 'unknown'` and do not hide the advisory.
- If SBOM or VEX documents are absent or invalid, continue the normal dependency scan and emit diagnostics only.
- If optional LLM triage is disabled or fails, return the deterministic findings unchanged.

## Proposed File-Level Changes

### New modules likely needed

- Create: `src/security/secret-validation.ts`
  Purpose: keyword/prefix prefilters, structural validators, context-aware filters, and reusable secret detector metadata.
- Create: `src/security/secret-verifier.ts`
  Purpose: optional active verification adapters and result normalization for supported providers.
- Create: `src/security/secret-triage.ts`
  Purpose: optional late-stage classifier or LLM triage for ambiguous generic matches only.
- Create: `src/security/dependency-inventory.ts`
  Purpose: normalize changed manifests and lockfiles into a package inventory independent of advisory source shape.
- Create: `src/security/dependency-advisories.ts`
  Purpose: advisory normalization, multi-source correlation, severity normalization, fix extraction, and source attribution.
- Create: `src/security/dependency-reachability.ts`
  Purpose: lightweight deterministic reachability and package-use evidence from changed files and available file contents.
- Create: `src/security/malicious-package-scanner.ts`
  Purpose: OSS-first heuristics for typosquatting, install-script risk, new package novelty, and suspicious metadata.
- Create: `src/security/dependency-sbom.ts`
  Purpose: import CycloneDX/SPDX-style inventory fragments plus minimal VEX state mapping.
- Create: `tests/security/secret-scanner.test.ts`
- Create: `tests/security/dependency-scanner.test.ts`
- Create: `tests/review/review-pipeline.test.ts`

### Existing modules to extend

- Modify: `src/security/secret-scanner.ts`
  Replace single-pass line regex scanning with a staged pipeline while keeping the current rules as the initial candidate source.
- Modify: `src/security/dependency-scanner.ts`
  Turn the current OSV-only workflow into an orchestrator over inventory, advisory correlation, reachability, remediation, malicious-package heuristics, and SBOM/VEX overlays.
- Modify: `src/review/contracts.ts`
  Extend secret and dependency finding types, plus scanner diagnostics and any pipeline-facing evidence fields.
- Modify: `src/review/review-pipeline.ts`
  Thread richer finding data, suppression/baseline lookup, fallback diagnostics, and safer dedup keys into the pipeline.
- Modify: `src/storage/schema.ts`
  Add the minimal persistence required for suppressions, baselines, and durable security finding state.
- Modify: `src/storage/store.ts`
  Add direct read/write helpers for the new security persistence records.
- Modify: `src/storage/sqlite.ts`
  Re-export any new store types or methods.
- Modify: `tests/integration/m006-s02-indexing-security.test.ts`
  Keep high-level integration coverage for end-to-end scanner behavior and persistence wiring.

## Rollout Strategy

Use a four-phase rollout with explicit verification between phases.

1. Phase 1: richer contracts and layered secret detection without network verification.
2. Phase 2: secret verification, suppression, and baseline state.
3. Phase 3: dependency inventory and advisory correlation beyond OSV-shaped assumptions.
4. Phase 4: reachability, malicious-package heuristics, SBOM/VEX overlays, and optional ambiguous-case triage.

Each phase must keep a working deterministic fallback so OpenReview can continue producing useful findings even when enrichment steps fail.

## Phase 1: Contracts And Layered Secret Detection

### Task 1: Add canonical security finding states and pipeline coverage

**Files:**
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-pipeline.ts`
- Create: `tests/review/review-pipeline.test.ts`
- Modify: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Cover:

- secret and dependency scanner findings can carry the new state fields without breaking the current review result contract
- degraded pipeline mode still returns scanner findings when the LLM fails
- dedup no longer collapses unrelated security findings that share a path and line but differ by rule or advisory identity
- scanner diagnostics expose counts for validated, suppressed, baselined, and unknown-state findings when present

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/review/review-pipeline.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because the richer security state model and pipeline handling do not exist yet.

**Step 3: Write minimal implementation**

Extend the contracts first, then update `runReviewPipeline` and its finding conversion helpers so new fields survive merge, filtering, and degraded-mode output. Keep the old title/body wording stable unless state-aware wording is required by a test.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/review/review-pipeline.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/review/contracts.ts src/review/review-pipeline.ts tests/review/review-pipeline.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: add canonical security finding states"
```

### Task 2: Replace single-pass secret scanning with a layered deterministic pipeline

**Files:**
- Create: `src/security/secret-validation.ts`
- Modify: `src/security/secret-scanner.ts`
- Create: `tests/security/secret-scanner.test.ts`
- Modify: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Cover:

- provider-specific detectors still catch existing AWS, GitHub, Slack, Stripe, JWT, PEM, and database credential patterns
- keyword and prefix prefilters prevent expensive generic matching on clearly irrelevant lines
- structural validators reject malformed provider-specific candidates that currently match only by regex shape
- context-aware filters suppress example values, documentation snippets, obvious placeholders, and minified or generated content
- generic findings only survive when deterministic provider-specific detectors do not already explain the line

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/security/secret-scanner.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because `src/security/secret-validation.ts` does not exist and `src/security/secret-scanner.ts` is still single-pass.

**Step 3: Write minimal implementation**

Evolve the current scanner in stages:

1. parse added diff lines as today
2. run cheap keyword and prefix gating
3. produce provider-specific candidates first
4. apply local structural validation and context filters
5. emit generic findings only for surviving leftovers with lower confidence and `detectionKind: 'generic'`

Keep the current regex catalog as the starting rule set. Do not add active verification or LLM triage in this task.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/security/secret-scanner.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/security/secret-validation.ts src/security/secret-scanner.ts tests/security/secret-scanner.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: layer deterministic secret validation"
```

## Phase 2: Secret Verification, Suppression, And Baselines

### Task 3: Add persisted suppression and baseline state for security findings

**Files:**
- Modify: `src/storage/schema.ts`
- Modify: `src/storage/store.ts`
- Modify: `src/storage/sqlite.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `tests/integration/m006-s02-indexing-security.test.ts`
- Modify: `tests/review/feedback-learning.test.ts`

**Step 1: Write the failing test**

Cover:

- a new generic security state table can persist suppression and baseline records by repository plus finding fingerprint
- secret and dependency findings can be marked `suppressed` or `baselined` without deleting the underlying evidence
- the review pipeline can filter or downgrade suppressed findings according to policy while still surfacing diagnostics counts
- feedback-oriented storage tests continue to pass after the schema migration

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/integration/m006-s02-indexing-security.test.ts tests/review/feedback-learning.test.ts tests/review/review-pipeline.test.ts`
Expected: FAIL because the schema and store do not yet persist security finding state.

**Step 3: Write minimal implementation**

Add one small persistence layer only:

- table name: `security_finding_states`
- key columns: repository, category, fingerprint
- behavior columns: status, reason, created_at, updated_at, expires_at, metadata_json

Add store methods for upsert, lookup, and list-by-repository. Reuse the existing fingerprinting approach where possible instead of inventing a second identity system.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/integration/m006-s02-indexing-security.test.ts tests/review/feedback-learning.test.ts tests/review/review-pipeline.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/storage/schema.ts src/storage/store.ts src/storage/sqlite.ts src/review/contracts.ts src/review/review-pipeline.ts tests/integration/m006-s02-indexing-security.test.ts tests/review/feedback-learning.test.ts tests/review/review-pipeline.test.ts
git commit -s -m "feat: persist security finding suppression state"
```

### Task 4: Add optional active secret verification and ambiguous-case triage

**Files:**
- Create: `src/security/secret-verifier.ts`
- Create: `src/security/secret-triage.ts`
- Modify: `src/security/secret-scanner.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `tests/security/secret-scanner.test.ts`
- Modify: `tests/review/review-pipeline.test.ts`

**Step 1: Write the failing test**

Cover:

- supported provider secrets can be marked `valid`, `invalid`, `unknown`, `not_supported`, or `error` without changing deterministic detection coverage
- verifier failures and timeouts never drop findings; they only change state and diagnostics
- optional triage runs only for low-confidence generic matches that survive deterministic validation
- when triage is disabled or errors, the deterministic generic finding is returned unchanged

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/security/secret-scanner.test.ts tests/review/review-pipeline.test.ts`
Expected: FAIL because verification and ambiguous-case triage hooks are not implemented.

**Step 3: Write minimal implementation**

Add two narrow interfaces:

- verifier interface: provider-specific check returning normalized verification state plus optional evidence
- triage interface: accepts ambiguous generic findings only and returns keep/drop plus explanation metadata

Wire both as optional dependencies. Default behavior must remain deterministic and offline-safe.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/security/secret-scanner.test.ts tests/review/review-pipeline.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/security/secret-verifier.ts src/security/secret-triage.ts src/security/secret-scanner.ts src/review/contracts.ts src/review/review-pipeline.ts tests/security/secret-scanner.test.ts tests/review/review-pipeline.test.ts
git commit -s -m "feat: add secret verification and triage hooks"
```

## Phase 3: Dependency Inventory And Advisory Correlation

### Task 5: Build a normalized dependency inventory layer for changed manifests and lockfiles

**Files:**
- Create: `src/security/dependency-inventory.ts`
- Modify: `src/security/dependency-scanner.ts`
- Create: `tests/security/dependency-scanner.test.ts`
- Modify: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Cover:

- `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `requirements.txt`, `Pipfile.lock`, `poetry.lock`, `Cargo.lock`, `go.sum`, `Gemfile.lock`, and `pom.xml` can produce normalized inventory entries when enough data is present
- direct dependencies and lockfile-resolved transitive packages are distinguishable
- malformed files degrade gracefully back to the current limited extraction path
- inventory entries retain source file path, package manager, direct/transitive flag, and version provenance

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because `src/security/dependency-inventory.ts` does not exist and current extraction is too narrow.

**Step 3: Write minimal implementation**

Split dependency extraction out of `src/security/dependency-scanner.ts` into a small inventory builder that returns a normalized shape:

- package name
- resolved version
- ecosystem
- source manifest or lockfile
- dependency kind: direct or transitive
- package manager metadata needed later for remediation and reachability

Keep the old extraction code as the fallback implementation for files the new parser cannot yet normalize.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/security/dependency-inventory.ts src/security/dependency-scanner.ts tests/security/dependency-scanner.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: normalize dependency inventory extraction"
```

### Task 6: Normalize advisory correlation, remediation, and source attribution

**Files:**
- Create: `src/security/dependency-advisories.ts`
- Modify: `src/security/dependency-scanner.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `tests/security/dependency-scanner.test.ts`
- Modify: `tests/review/review-pipeline.test.ts`

**Step 1: Write the failing test**

Cover:

- OSV responses are normalized into a source-agnostic advisory shape
- advisories with fixed versions, withdrawn states, aliases, or missing CVSS data map cleanly into finding state and remediation fields
- multiple advisory records for the same package can be merged without duplicate review comments
- pipeline output surfaces advisory source names and fix guidance without changing degraded behavior

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts`
Expected: FAIL because advisory normalization and remediation state are not implemented.

**Step 3: Write minimal implementation**

Introduce one normalized advisory model and keep OSV as the first adapter. The normalized shape should include:

- advisory ID and aliases
- source name
- summary and severity
- fixed version or range when known
- withdrawn flag
- exploitability metadata fields that can be filled later

Update `depVulnToFinding` so review comments reflect remediation state and source attribution without requiring any new provider.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/security/dependency-advisories.ts src/security/dependency-scanner.ts src/review/contracts.ts src/review/review-pipeline.ts tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts
git commit -s -m "feat: normalize dependency advisory correlation"
```

## Phase 4: Reachability, Malicious Packages, SBOM/VEX, And Hardening

### Task 7: Add reachability, exploitability, and malicious-package heuristics

**Files:**
- Create: `src/security/dependency-reachability.ts`
- Create: `src/security/malicious-package-scanner.ts`
- Modify: `src/security/dependency-scanner.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `tests/security/dependency-scanner.test.ts`
- Modify: `tests/review/review-pipeline.test.ts`
- Modify: `tests/integration/m006-s02-indexing-security.test.ts`

**Step 1: Write the failing test**

Cover:

- changed-file imports and available file contents can mark a vulnerable package as `reachable` or leave it `unknown` when evidence is incomplete
- exploitability metadata can raise or lower priority without hiding the advisory
- newly introduced packages with suspicious names, install scripts, or metadata are emitted as malicious-package findings even when no CVE is present
- current dependency findings remain visible when reachability and exploitability cannot be computed

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: FAIL because reachability and malicious-package heuristics are not implemented.

**Step 3: Write minimal implementation**

Keep this deterministic and local-first:

- infer reachability from changed imports, lockfile package presence, and available file contents
- keep `reachabilityState: 'unknown'` when evidence is insufficient
- add a small malicious-package heuristic pass for typosquatting distance, suspicious install scripts, brand-new package introduction, and risky publish metadata when present in the scanned artifact

Do not add a heavyweight SCA engine or remote graph service in this task.

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/security/dependency-reachability.ts src/security/malicious-package-scanner.ts src/security/dependency-scanner.ts src/review/contracts.ts src/review/review-pipeline.ts tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts tests/integration/m006-s02-indexing-security.test.ts
git commit -s -m "feat: add dependency reachability heuristics"
```

### Task 8: Add SBOM/VEX overlays and finalize scanner diagnostics

**Files:**
- Create: `src/security/dependency-sbom.ts`
- Modify: `src/security/dependency-scanner.ts`
- Modify: `src/review/contracts.ts`
- Modify: `src/review/review-pipeline.ts`
- Modify: `tests/security/dependency-scanner.test.ts`
- Modify: `tests/review/review-pipeline.test.ts`

**Step 1: Write the failing test**

Cover:

- CycloneDX or SPDX-style package lists can enrich or reconcile the inventory when attached as changed artifacts
- VEX statements can downgrade a finding to `not_affected`, `fixed`, or `under_investigation` without deleting the underlying advisory evidence
- invalid or partial SBOM/VEX documents produce diagnostics and fall back to the normal dependency scan
- pipeline diagnostics include counts for reachable, fixable, malicious-suspected, suppressed, and VEX-adjusted findings

**Step 2: Run test to verify it fails**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts`
Expected: FAIL because SBOM/VEX overlays and final diagnostics are not implemented.

**Step 3: Write minimal implementation**

Add a lightweight parser and overlay step only:

- detect likely SBOM or VEX documents among changed files
- normalize package identifiers and VEX states into the dependency finding model
- apply VEX as an evidence overlay, not as silent deletion
- leave the base advisory correlation untouched when no valid SBOM/VEX data exists

**Step 4: Run tests to verify they pass**

Run: `npm test -- tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts`
Expected: PASS.

**Step 5: Commit**

```bash
git add src/security/dependency-sbom.ts src/security/dependency-scanner.ts src/review/contracts.ts src/review/review-pipeline.ts tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts
git commit -s -m "feat: add sbom and vex dependency overlays"
```

## Final Verification Gate

After Task 8, run the focused suite and then the repo-wide type check before claiming the bundle is complete.

Run: `npm test -- tests/security/secret-scanner.test.ts tests/security/dependency-scanner.test.ts tests/review/review-pipeline.test.ts tests/integration/m006-s02-indexing-security.test.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

Run: `npm run test`
Expected: PASS, or document unrelated pre-existing failures before merge.

## Notes For Implementation

- Keep the current `SECRET_RULES` list as the starting point, but reorganize it into provider-aware metadata before expanding the rule count.
- Do not introduce a new remote service dependency just to support advisory correlation or secret verification; wrap external calls behind small interfaces and ship them as optional adapters.
- Prefer deterministic scoring and explicit state transitions over opaque ranking logic.
- Keep LLM usage off by default for this bundle and limited to explaining or triaging generic ambiguous findings only after deterministic filters complete.
- Split giant integration coverage in `tests/integration/m006-s02-indexing-security.test.ts` only when the new focused unit tests are already in place and preserving the original behavior proof.

Plan complete and saved to `docs/plans/2026-04-08-security-scanning-upgrades.md`. Two execution options:

**1. Subagent-Driven (this session)** - I dispatch fresh subagent per task, review between tasks, fast iteration

**2. Parallel Session (separate)** - Open new session with executing-plans, batch execution with checkpoints

Which approach?
