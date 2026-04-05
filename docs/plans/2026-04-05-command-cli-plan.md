# Command CLI Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the current flag-only local entrypoint with a real subcommand CLI built around `openreview <command>`, while keeping the shared review/server/runtime logic intact.

**Architecture:** Keep all command wiring under `src/cli` and treat the CLI as a thin layer over existing runtime code: the `review` command wraps the current local review flow, `serve` wraps server startup, and `inspect` wraps the existing runtime inspection helpers. Use `cac` as the only new CLI dependency, keep adapters thin, and preserve the existing `runOpenReviewCli` helper during migration so current tests and verification scripts do not all need to change at once.

**Tech Stack:** TypeScript, Vitest, Node 20, `cac`, existing review engine, existing HTTP server runtime, existing SQLite/runtime inspection helpers.

---

### Task 1: Lock The New CLI UX And Add The Program Skeleton

**Files:**
- Modify: `package.json`
- Create: `src/cli/index.ts`
- Create: `src/cli/program.ts`
- Modify: `src/cli/main.ts`
- Add: `tests/cli/program.test.ts`

**Step 1: Write the failing tests**

Add tests for the command surface the repo is moving to:
- `openreview --help` shows `review`, `serve`, and `inspect`
- `openreview inspect --help` shows `config`, `memory`, and `runs`
- `openreview` with no subcommand exits non-zero and prints top-level help
- an unknown subcommand exits non-zero and prints a concise usage error

Use assertions shaped like:

```ts
await expect(runCli(['--help'])).resolves.toEqual(
  expect.objectContaining({ exitCode: 0, stdout: expect.stringContaining('review') }),
);

await expect(runCli([])).resolves.toEqual(
  expect.objectContaining({ exitCode: 1, stderr: expect.stringContaining('Missing command') }),
);
```

**Step 2: Run test to verify it fails**

Run:
`npm test -- tests/cli/program.test.ts`

Expected: failures because no real command program exists yet.

**Step 3: Write minimal implementation**

Implement the command skeleton only:
- add `cac` to `dependencies`
- create `src/cli/program.ts` with a `buildCliProgram()` and `runCli(args)` entry
- create `src/cli/index.ts` as the process entrypoint for the real CLI
- keep `src/cli/main.ts` as a thin adapter so existing imports of `runOpenReviewCli(...)` still work during migration
- add top-level help/version wiring and a single shared unknown-command / missing-command error path

Target structure after this task:

```text
src/cli/
  index.ts
  main.ts
  program.ts
```

**Step 4: Run tests to verify it passes**

Run:
- `npm test -- tests/cli/program.test.ts`
- `npm run typecheck`

Expected: green tests and no type errors.

**Step 5: Commit**

`git add package.json src/cli/index.ts src/cli/program.ts src/cli/main.ts tests/cli/program.test.ts`

`git commit -s -m "feat(cli): add command program skeleton"`

### Task 2: Move Local Review Into `openreview review`

**Files:**
- Create: `src/cli/commands/review.ts`
- Modify: `src/cli/command.ts`
- Modify: `src/cli/program.ts`
- Modify: `src/cli/main.ts`
- Add: `tests/cli/review-command.test.ts`
- Modify: `tests/integration/s03-cli-review.test.ts`

**Step 1: Write the failing tests**

Add tests for the real review subcommand:
- `openreview review --staged --cwd <repo>` preserves the current happy path
- `openreview review --worktree --cwd <repo>` and `--branch main --cwd <repo>` still work
- conflicting target flags fail with a usage error
- `--branch` without a ref fails with a usage error
- `openreview review --help` shows the review-specific options

Keep the existing `runOpenReviewCli(...)` contract alive, but reframe it as a compatibility helper that dispatches through the new review command implementation.

Example assertion:

```ts
await expect(runCli(['review', '--staged', '--cwd', repo.cwd], { reviewEngine })).resolves.toEqual(
  expect.objectContaining({ exitCode: 0, stdout: expect.stringContaining('OpenReview') }),
);
```

**Step 2: Run test to verify it fails**

Run:
`npm test -- tests/cli/review-command.test.ts tests/integration/s03-cli-review.test.ts`

Expected: failures because the review command is not registered yet.

**Step 3: Write minimal implementation**

Implement only the review command path:
- move current local-review execution into `src/cli/commands/review.ts`
- keep `src/cli/command.ts` focused on review target parsing and validation
- register `review` from `src/cli/program.ts`
- update `src/cli/main.ts` so `runOpenReviewCli(args, options)` internally routes through the new review command instead of directly parsing raw flags

Command UX for v1:

```bash
openreview review --staged
openreview review --worktree
openreview review --branch main
openreview review --staged --cwd /path/to/repo
```

Do not keep an implicit top-level default review mode at the root command. The real CLI should require `review` explicitly.

**Step 4: Run tests to verify it passes**

Run:
- `npm test -- tests/cli/review-command.test.ts tests/integration/s03-cli-review.test.ts`
- `npm run typecheck`

Expected: review command passes and the compatibility helper still keeps existing integration coverage green.

**Step 5: Commit**

`git add src/cli/commands/review.ts src/cli/command.ts src/cli/program.ts src/cli/main.ts tests/cli/review-command.test.ts tests/integration/s03-cli-review.test.ts`

`git commit -s -m "feat(cli): add review subcommand"`

### Task 3: Add `openreview serve` Without Forking Server Startup Logic

**Files:**
- Create: `src/cli/commands/serve.ts`
- Modify: `src/cli/program.ts`
- Modify: `src/http/server.ts`
- Add: `tests/cli/serve-command.test.ts`

**Step 1: Write the failing tests**

Add tests for:
- `openreview serve --help` showing a server-oriented description
- the serve command calling the existing server startup path exactly once
- startup failures surfacing through the shared CLI error handling path

Prefer mocking the exported server helper rather than spinning up a real listener in unit tests.

**Step 2: Run test to verify it fails**

Run:
`npm test -- tests/cli/serve-command.test.ts`

Expected: failures because the serve command is not registered and there is no shared server-run helper.

**Step 3: Write minimal implementation**

Implement a shared, reusable startup path:
- extract the process-oriented startup flow in `src/http/server.ts` into an exported helper that the file-local `main()` and the new CLI command can both call
- create `src/cli/commands/serve.ts` as a thin wrapper over that helper
- register `serve` in `src/cli/program.ts`

Do not duplicate lifecycle handling, shutdown wiring, or startup logging inside the CLI command.

**Step 4: Run tests to verify it passes**

Run:
- `npm test -- tests/cli/serve-command.test.ts`
- `npm run typecheck`

Expected: green tests and no duplicated startup logic.

**Step 5: Commit**

`git add src/cli/commands/serve.ts src/cli/program.ts src/http/server.ts tests/cli/serve-command.test.ts`

`git commit -s -m "feat(cli): add serve subcommand"`

### Task 4: Add `inspect config`, `inspect memory`, And `inspect runs`

**Files:**
- Create: `src/cli/commands/inspect/config.ts`
- Create: `src/cli/commands/inspect/memory.ts`
- Create: `src/cli/commands/inspect/runs.ts`
- Modify: `src/cli/program.ts`
- Modify: `scripts/inspect-config.ts`
- Modify: `scripts/inspect-memory.ts`
- Modify: `scripts/inspect-runs.ts`
- Add: `tests/cli/inspect-command.test.ts`

**Step 1: Write the failing tests**

Add tests for:
- `openreview inspect config` returning the same JSON shape as the current script
- `openreview inspect memory --cwd <repo> --target worktree` returning the same memory payload shape as the current script
- `openreview inspect runs` returning deliveries, review runs, summaries, and publications
- `openreview inspect --help` and subcommand `--help` output

Use fixtures and snapshots sparingly; prefer direct assertions on JSON keys already used by the repo.

**Step 2: Run test to verify it fails**

Run:
`npm test -- tests/cli/inspect-command.test.ts`

Expected: failures because the inspect subcommands do not exist yet.

**Step 3: Write minimal implementation**

Implement the inspect family as thin wrappers around code that already exists:
- `inspect config` uses `loadEnv()` and `summarizeRuntimeConfig(...)`
- `inspect memory` uses `buildLocalReviewRequest(...)`
- `inspect runs` uses `createReviewStateStore(...)` and `summarizeRecentRuns(...)`
- keep `scripts/inspect-config.ts`, `scripts/inspect-memory.ts`, and `scripts/inspect-runs.ts` as temporary thin adapters that call the new CLI handlers, so current ops flows do not break mid-migration

Command UX for v1:

```bash
openreview inspect config
openreview inspect memory --cwd /path/to/repo --target worktree
openreview inspect memory --cwd /path/to/repo --target branch --base-ref main
openreview inspect runs
```

**Step 4: Run tests to verify it passes**

Run:
- `npm test -- tests/cli/inspect-command.test.ts`
- `npm run typecheck`

Expected: the new commands match the old inspection behavior closely enough that package scripts and docs can move over cleanly.

**Step 5: Commit**

`git add src/cli/commands/inspect/config.ts src/cli/commands/inspect/memory.ts src/cli/commands/inspect/runs.ts src/cli/program.ts scripts/inspect-config.ts scripts/inspect-memory.ts scripts/inspect-runs.ts tests/cli/inspect-command.test.ts`

`git commit -s -m "feat(cli): add inspect subcommands"`

### Task 5: Rewire Package Scripts, Bin Entry, And User-Facing Docs

**Files:**
- Modify: `package.json`
- Modify: `README.md`
- Modify: `docs/uat/s03-local-cli-review-parity.md`
- Modify: `docs/uat/s04-self-host-and-final-proof.md`
- Modify: `docs/uat/m003-s01-provider-selection.md`
- Modify: `docs/uat/m003-s02-anthropic-provider.md`
- Modify: `docs/uat/m003-s03-self-host-ops.md`
- Modify: `docs/uat/m003-s04-multi-provider-deployment-proof.md`
- Modify: `docs/uat/m004-s01-review-memory.md`
- Modify: `docs/uat/m004-s02-memory-usefulness.md`
- Modify: `docs/uat/m004-s04-expansion-assembly.md`

**Step 1: Write the failing doc-and-wiring checks**

Add or update a small test that asserts the package wiring points at the real CLI entrypoint. If a dedicated package test feels excessive, validate this in the existing CLI program test by checking the exported entrypoint path assumptions after `npm run build`.

Document the exact commands that should replace the current flag-only entrypoints:

```bash
npm run openreview -- review --staged
npm run openreview -- serve
npm run openreview -- inspect config
npm run openreview -- inspect memory --cwd <repo> --target worktree
npm run openreview -- inspect runs
```

**Step 2: Run the failing verification commands**

Run:
- `npm run build`
- `node dist/src/cli/index.js --help`
- `node dist/src/cli/index.js review --help`
- `node dist/src/cli/index.js inspect --help`

Expected: either missing output or stale documentation/package wiring before the edits.

**Step 3: Write minimal implementation**

Update package wiring only as far as needed for v1:
- add a package `bin` entry pointing to `dist/src/cli/index.js`
- add an `openreview` npm script pointing to `tsx src/cli/index.ts`
- change `review:local`, `inspect:config`, `inspect:memory`, and `inspect:runs` to call the new CLI so existing shortcuts still work
- update README and UAT docs from flag-only usage to real subcommand usage
- keep help text concise and consistent across README, package scripts, and `cac` output

Do not add a second parallel CLI entrypoint.

**Step 4: Run verification to verify it passes**

Run:
- `npm run build`
- `node dist/src/cli/index.js --help`
- `node dist/src/cli/index.js review --staged --help`
- `node dist/src/cli/index.js inspect config`

Expected: built CLI entrypoint works and docs reference the real command tree.

**Step 5: Commit**

`git add package.json README.md docs/uat/s03-local-cli-review-parity.md docs/uat/s04-self-host-and-final-proof.md docs/uat/m003-s01-provider-selection.md docs/uat/m003-s02-anthropic-provider.md docs/uat/m003-s03-self-host-ops.md docs/uat/m003-s04-multi-provider-deployment-proof.md docs/uat/m004-s01-review-memory.md docs/uat/m004-s02-memory-usefulness.md docs/uat/m004-s04-expansion-assembly.md`

`git commit -s -m "docs(cli): rewire command-based CLI usage"`

### Task 6: Final Verification And Cleanup Checkpoint

**Files:**
- Modify: `tests/cli/program.test.ts`
- Modify: `tests/cli/review-command.test.ts`
- Modify: `tests/cli/serve-command.test.ts`
- Modify: `tests/cli/inspect-command.test.ts`
- Modify: `tests/integration/s03-cli-review.test.ts`

Only touch these files if final verification reveals missing assertions or brittle coverage.

**Step 1: Run targeted CLI coverage**

Run:
`npm test -- tests/cli/program.test.ts tests/cli/review-command.test.ts tests/cli/serve-command.test.ts tests/cli/inspect-command.test.ts tests/integration/s03-cli-review.test.ts`

**Step 2: Run repo-wide safety checks**

Run:
- `npm run typecheck`
- `npm run build`
- `npm test`

Expected: all pass.

**Step 3: Run command-level smoke checks from built output**

Run:
- `node dist/src/cli/index.js --help`
- `node dist/src/cli/index.js review --help`
- `node dist/src/cli/index.js serve --help`
- `node dist/src/cli/index.js inspect --help`

Expected: every v1 command renders help cleanly and exits successfully.

**Step 4: Review compatibility shims intentionally**

Confirm before closing the work:
- `runOpenReviewCli(...)` remains available as a compatibility helper for existing tests/scripts
- `review:local` and the `inspect:*` npm scripts now route through the new CLI
- old standalone script files are only thin adapters, not the source of truth

If any adapter is still carrying business logic, move that logic into `src/cli` before finishing.

**Step 5: Commit**

`git add -A`

`git commit -s -m "test(cli): verify command CLI migration"`

---

## Final Shape Target

```text
src/cli/
  index.ts
  main.ts
  program.ts
  command.ts
  commands/
    review.ts
    serve.ts
    inspect/
      config.ts
      memory.ts
      runs.ts
```

## V1 Command Surface

```bash
openreview review --staged
openreview review --worktree
openreview review --branch main
openreview serve
openreview inspect config
openreview inspect memory --cwd <repo> --target worktree
openreview inspect runs
```

## Notes For Implementation

- Prefer `cac` only. Do not add a heavier command framework.
- Keep CLI modules thin; existing review, server, and runtime-inspection code should remain the source of truth.
- Treat help and usage failures as part of the product surface, not incidental behavior.
- Preserve current helper exports where they reduce migration churn, but make `src/cli` the only place where command wiring lives.
