# Styled CLI Output Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Transform OpenReview's plain-text CLI output into professional styled terminal output with severity colors, spinners, box panels, and a banner — while keeping json/agent formats untouched.

**Architecture:** Two-layer approach. `@clack/prompts` handles interactive elements (spinner during review, intro banner) by writing directly to stdout. `picocolors` handles all styled text rendering inside `output-renderer.ts`, returning ANSI-coded strings through the existing `CliCommandResult` architecture. Only the `text` format gets styled; `json` and `agent` remain plain.

**Tech Stack:** `picocolors` (colors), `@clack/prompts` (spinner + banner), `strip-ansi` (test assertions)

---

### Task 1: Install dependencies

**Files:**
- Modify: `package.json`

**Step 1: Install production deps**

```bash
npm install picocolors @clack/prompts
```

**Step 2: Install dev dep for test ANSI stripping**

```bash
npm install -D strip-ansi
```

**Step 3: Verify install**

```bash
node -e "import pc from 'picocolors'; console.log(pc.green('ok'))"
```

Expected: green "ok" text

**Step 4: Commit**

```bash
git add package.json package-lock.json
git commit -s -m "chore: add picocolors and @clack/prompts for styled CLI output"
```

---

### Task 2: Create theme module — design tokens for styled CLI

**Files:**
- Create: `src/cli/ui/theme.ts`

**Step 1: Write the theme module**

This module defines all visual constants: severity colors, icons, symbols, and helper formatters. Everything is a pure function returning strings.

```typescript
// src/cli/ui/theme.ts
import pc from 'picocolors';
import type { ReviewSeverity } from '../../review/review-engine.js';

// ── Symbols (Unicode) ────────────────────────────
export const SYM = {
  bullet:       '●',
  diamondFill:  '◆',
  diamondOpen:  '◇',
  triangle:     '▲',
  square:       '■',
  guide:        '│',
  start:        '┌',
  end:          '└',
  hRule:        '─',
  boxTopLeft:   '╭',
  boxTopRight:  '╮',
  boxBotLeft:   '╰',
  boxBotRight:  '╯',
  arrow:        '→',
} as const;

// ── Severity styling ─────────────────────────────
const severityConfig: Record<ReviewSeverity, {
  color: (s: string) => string;
  icon: string;
  label: string;
}> = {
  critical: { color: pc.red,    icon: SYM.square,       label: 'CRITICAL' },
  high:     { color: pc.red,    icon: SYM.triangle,     label: 'HIGH' },
  medium:   { color: pc.yellow, icon: SYM.triangle,     label: 'MEDIUM' },
  low:      { color: pc.blue,   icon: SYM.bullet,       label: 'LOW' },
  nit:      { color: pc.gray,   icon: SYM.diamondOpen,  label: 'NIT' },
};

export function severityBadge(severity: ReviewSeverity): string {
  const cfg = severityConfig[severity];
  return cfg.color(`${cfg.icon} ${cfg.label}`);
}

export function severityColor(severity: ReviewSeverity): (s: string) => string {
  return severityConfig[severity].color;
}

// ── Outcome styling ──────────────────────────────
export function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case 'success': return pc.green(pc.bold('passed'));
    case 'failure': return pc.red(pc.bold('failed'));
    default:        return pc.yellow(pc.bold(outcome));
  }
}

// ── Generic helpers ──────────────────────────────
export function dim(s: string): string {
  return pc.dim(s);
}

export function bold(s: string): string {
  return pc.bold(s);
}

export function heading(s: string): string {
  return pc.bold(pc.cyan(s));
}

export function location(file: string, line?: number): string {
  return pc.dim(`${file}${line != null ? `:${line}` : ''}`);
}

// ── Box builder (picocolors, returns string) ─────
export function styledBox(content: string, title?: string): string {
  const lines = content.split('\n');
  const maxLen = Math.max(...lines.map(l => stripAnsiLength(l)));
  const innerWidth = Math.max(maxLen, (title?.length ?? 0) + 2, 40);

  const titleBar = title
    ? `${SYM.boxTopLeft}${SYM.hRule} ${pc.bold(title)} ${SYM.hRule.repeat(Math.max(0, innerWidth - title.length - 3))}${SYM.boxTopRight}`
    : `${SYM.boxTopLeft}${SYM.hRule.repeat(innerWidth + 2)}${SYM.boxTopRight}`;

  const bottom = `${SYM.boxBotLeft}${SYM.hRule.repeat(innerWidth + 2)}${SYM.boxBotRight}`;

  const body = lines.map(l => {
    const padding = innerWidth - stripAnsiLength(l);
    return `${SYM.guide} ${l}${' '.repeat(Math.max(0, padding))} ${SYM.guide}`;
  });

  return [titleBar, ...body, bottom].join('\n');
}

// ── ANSI-aware string length ─────────────────────
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*m/g;
function stripAnsiLength(s: string): number {
  return s.replace(ANSI_RE, '').length;
}
```

**Step 2: Verify it compiles**

```bash
npx tsc --noEmit -p tsconfig.json
```

Expected: no errors

**Step 3: Commit**

```bash
git add src/cli/ui/theme.ts
git commit -s -m "feat(cli): add styled theme module with severity colors and box builder"
```

---

### Task 3: Rewrite text renderer to use styled output

**Files:**
- Modify: `src/cli/output-renderer.ts`

**Step 1: Rewrite `renderTextReviewResult` with styled output**

Replace the current `renderTextReviewResult` function. Keep `renderAgentReviewResult` and all other functions completely unchanged.

The new text renderer should produce output like:

```
╭─ OpenReview ──────────────────────────────────╮
│ Outcome: passed                               │
│ Files: 5 | +120 / -45 | Concerns: 3          │
╰───────────────────────────────────────────────╯

Checks passed. No critical issues found in the staged changes.

■ CRITICAL  src/auth.ts:42 — Timing attack vulnerability
  The comparison uses === which is vulnerable to timing attacks.
  Use crypto.timingSafeEqual() instead.
  OWASP: A02:2021 — Cryptographic Failures
  CWE: CWE-208

▲ HIGH  src/db.ts:87 — Unhandled promise rejection
  The database query result is not awaited.

● LOW  src/utils.ts:12 — Unused import
  The import 'lodash' is not used.
```

Implementation:

```typescript
import pc from 'picocolors';
import { severityBadge, severityColor, outcomeLabel, styledBox, dim, bold, heading, location, SYM } from './ui/theme.js';
```

Then rewrite `renderTextReviewResult`:

```typescript
function renderTextReviewResult(
  result: ReviewResult,
  options: { memoryContext?: ReviewMemoryContext },
): string {
  const lines: string[] = [];

  // ── Header box ─────────────────────────────────
  const headerLines: string[] = [];
  headerLines.push(`Outcome: ${outcomeLabel(result.outcome)}`);
  if (result.prComplexity) {
    const c = result.prComplexity;
    headerLines.push(
      `Files: ${bold(String(c.fileCount))} | ${pc.green(`+${c.totalAdditions}`)} / ${pc.red(`-${c.totalDeletions}`)} | Concerns: ${bold(String(c.concernCount))}`,
    );
    headerLines.push(dim(c.verdict));
  }
  lines.push(styledBox(headerLines.join('\n'), 'OpenReview'));
  lines.push('');

  // ── Summary ────────────────────────────────────
  lines.push(result.summary);
  lines.push('');

  // ── Walkthrough ────────────────────────────────
  if (result.walkthroughSummary) {
    lines.push(heading('Walkthrough Summary:'));
    lines.push(result.walkthroughSummary);
    lines.push('');
  }

  // ── Risk summary ───────────────────────────────
  if (result.riskSummary) {
    lines.push(heading('Risk Summary:'));
    lines.push(result.riskSummary);
    lines.push('');
  }

  // ── Findings ───────────────────────────────────
  if (result.findings.length > 0) {
    const sorted = [...result.findings].sort(
      (a, b) => severityRank[a.severity] - severityRank[b.severity],
    );
    for (const finding of sorted) {
      const badge = severityBadge(finding.severity);
      const loc = location(finding.path, finding.line);
      lines.push(`${badge}  ${loc} ${dim('—')} ${bold(finding.title)}`);
      lines.push(`  ${finding.body}`);
      if (finding.reproductionSteps) {
        lines.push(`  ${dim('Repro:')} ${finding.reproductionSteps}`);
      }
      if (finding.owaspCategory) {
        lines.push(`  ${dim('OWASP:')} ${finding.owaspCategory}`);
      }
      if (finding.cweId) {
        lines.push(`  ${dim('CWE:')} ${finding.cweId}`);
      }
      lines.push('');
    }
  }

  // ── Memory diagnostics ─────────────────────────
  if (options.memoryContext) {
    lines.push(dim('Memory:'));
    if (options.memoryContext.diagnostics?.selectionStatus) {
      lines.push(dim(`  selection: ${options.memoryContext.diagnostics.selectionStatus}`));
    }
    if (typeof options.memoryContext.diagnostics?.selectedSourceCount === 'number') {
      lines.push(dim(`  selectedSources: ${options.memoryContext.diagnostics.selectedSourceCount}`));
    }
    if (options.memoryContext.diagnostics?.reason) {
      lines.push(dim(`  reason: ${options.memoryContext.diagnostics.reason}`));
    }
    lines.push('');
  }

  // ── Diagnostics ────────────────────────────────
  if (result.diagnostics) {
    lines.push(dim('Diagnostics:'));
    if (result.diagnostics.errorCode) {
      lines.push(dim(`  errorCode: ${result.diagnostics.errorCode}`));
    }
    if (result.diagnostics.message) {
      lines.push(dim(`  message: ${result.diagnostics.message}`));
    }
    if (result.diagnostics.provider) {
      lines.push(dim(`  provider: ${result.diagnostics.provider}`));
    }
    if (result.diagnostics.model) {
      lines.push(dim(`  model: ${result.diagnostics.model}`));
    }
    if (result.diagnostics.warnings) {
      for (const warning of result.diagnostics.warnings) {
        lines.push(pc.yellow(`  ${SYM.triangle} warning: ${warning}`));
      }
    }
  }

  return lines.join('\n').trimEnd();
}
```

**Step 2: Verify compilation**

```bash
npx tsc --noEmit -p tsconfig.json
```

**Step 3: Commit**

```bash
git add src/cli/output-renderer.ts
git commit -s -m "feat(cli): add styled text output with severity colors and summary box"
```

---

### Task 4: Add spinner to review command

**Files:**
- Modify: `src/cli/commands/review.ts`

**Step 1: Add spinner around engine.review() call**

The spinner is only shown for text format (not json/agent) and when stdout is a TTY.

```typescript
import { spinner as clackSpinner } from '@clack/prompts';

export async function runReviewCommand(
  options: ReviewCommandOptions,
  runtime: { reviewEngine?: ReviewEngine; env?: Env } = {},
): Promise<CliCommandResult> {
  validateReviewCommandOptions(options);

  const parsed = parseOpenReviewCliArgs(options);
  const reviewEngine = runtime.reviewEngine
    ?? createReviewEngine(createReviewProviderFromEnv({ env: runtime.env ?? loadEnv() }));
  const request = await buildLocalReviewRequest({
    target: parsed.target,
    ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
  });

  const useSpinner = (!parsed.format || parsed.format === 'text') && process.stdout.isTTY;
  let spin: ReturnType<typeof clackSpinner> | undefined;

  if (useSpinner) {
    spin = clackSpinner();
    spin.start('Analyzing changes...');
  }

  let result;
  try {
    result = await reviewEngine.review(request);
  } catch (err) {
    spin?.error('Review failed');
    throw err;
  }

  if (spin) {
    const count = result.findings.length;
    const msg = count > 0
      ? `Analysis complete — ${count} finding${count === 1 ? '' : 's'}`
      : 'Analysis complete — no issues found';
    spin.stop(msg);
  }

  return {
    exitCode: result.outcome === 'failure' ? 1 : 0,
    stdout: renderLocalReviewResult(result, {
      ...(request.memoryContext ? { memoryContext: request.memoryContext } : {}),
      target: {
        mode: parsed.target.mode,
        ...(parsed.target.baseRef ? { baseRef: parsed.target.baseRef } : {}),
        ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
      },
      ...(parsed.format ? { format: parsed.format } : {}),
    }),
    stderr: '',
  };
}
```

**Step 2: Verify compilation**

```bash
npx tsc --noEmit -p tsconfig.json
```

**Step 3: Commit**

```bash
git add src/cli/commands/review.ts
git commit -s -m "feat(cli): add spinner during review analysis"
```

---

### Task 5: Add banner to CLI entry point

**Files:**
- Modify: `src/cli/index.ts`

**Step 1: Add styled banner**

Only show the banner when running in a TTY (not piped). Use picocolors for the banner, not @clack/prompts (since we're in the entry point before any command runs).

```typescript
import pc from 'picocolors';

// Add before the main() function:
function printBanner(): void {
  if (!process.stdout.isTTY) return;
  const name = pc.bold(pc.cyan('OpenReview'));
  const ver = pc.dim('v0.1.0');
  const tagline = pc.dim('AI-Powered Code Review');
  process.stdout.write(`\n  ${name} ${ver}  ${tagline}\n\n`);
}
```

Call `printBanner()` as the first line in `main()`, but ONLY when the command is `review` (not for `inspect`, `serve`, or `--help`):

```typescript
async function main(): Promise<void> {
  try {
    const args = process.argv.slice(2);
    const isReview = args[0] === 'review' || (args.length > 0 && !['serve', 'inspect', '--help', '-h', '--version'].includes(args[0]));

    if (isReview && process.stdout.isTTY) {
      printBanner();
    }

    const result = await runCli(args);
    // ... rest unchanged
  }
}
```

**Step 2: Verify compilation**

```bash
npx tsc --noEmit -p tsconfig.json
```

**Step 3: Commit**

```bash
git add src/cli/index.ts
git commit -s -m "feat(cli): add styled banner on review command"
```

---

### Task 6: Update tests for ANSI output

**Files:**
- Modify: `tests/cli/output-renderer.test.ts`

**Step 1: Add strip-ansi helper**

The existing text-format tests use `.toContain()` to check for substrings. Since the output now includes ANSI codes, we need to strip them before assertion.

```typescript
import stripAnsi from 'strip-ansi';
```

Then wrap assertions:

```typescript
// Before:
expect(output).toContain('- warning: OpenRouter response was not valid ReviewResult JSON');

// After:
expect(stripAnsi(output)).toContain('warning: OpenRouter response was not valid ReviewResult JSON');
```

Update each text-format test to use `stripAnsi()` on the output before checking `.toContain()`.

The json and agent format tests remain completely unchanged (no ANSI in those formats).

**Step 2: Run tests**

```bash
npx vitest run tests/cli/output-renderer.test.ts
```

Expected: all pass

**Step 3: Run full test suite**

```bash
npx vitest run
```

Expected: all pass

**Step 4: Commit**

```bash
git add tests/cli/output-renderer.test.ts
git commit -s -m "test(cli): update text renderer assertions for ANSI output"
```

---

### Task 7: Build and verify end-to-end

**Step 1: Typecheck**

```bash
npm run typecheck
```

Expected: pass

**Step 2: Build**

```bash
npm run build
```

Expected: pass

**Step 3: Run full tests**

```bash
npx vitest run
```

Expected: all pass

**Step 4: Rebuild global link**

```bash
npm link
```

**Step 5: Visual verification**

```bash
openreview review --help
openreview --help
```

Expected: clean styled output

**Step 6: Final commit if any loose changes**

```bash
git add -A
git commit -s -m "feat(cli): styled CLI output with colors, spinners, and summary box"
```

---

## Architecture Notes

### What changes:
- Text format output now includes ANSI escape codes (picocolors)
- Review command shows a spinner during analysis (TTY only)
- Entry point shows a banner before review command (TTY only)

### What does NOT change:
- `json` format — plain JSON, no ANSI
- `agent` format — plain text, no ANSI
- `CliCommandResult` type — still `{ exitCode, stdout, stderr }`
- Non-TTY output (piped) — picocolors auto-disables when `NO_COLOR` is set or stdout is not a TTY
- All existing command registration, arg parsing, routing
