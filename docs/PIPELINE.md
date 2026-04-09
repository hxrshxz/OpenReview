# Review Pipeline

A stage-by-stage walkthrough of OpenReview's unified 9-stage review pipeline (`src/review/review-pipeline.ts`). Both the GitHub App server and the local CLI pass through the same function — `runReviewPipeline(input, options)`.

Default timeout: **360 seconds**. The entire pipeline is wrapped in a single timeout; if exceeded, a degraded result is built from any scanner findings already collected.

---

## Input and output

```
PipelineInput {
  request              ReviewRequest
    ├── diff           unified diff string
    ├── files          list of changed files (path, additions, deletions)
    ├── memory         BM25-selected repo context (README, package.json...)
    ├── gotchas        learned SUPPRESS/CAUTION/CONVENTION patterns
    └── reviewPolicy   .openreview.yml config (instructions, paths, limits...)

  rawDiff              original unformatted diff (for security scanners)
  fileContents         Map<path, content> for tree-sitter (server path only)
  prMetadata           PR title, body, commit messages
  changedFileContents  Map<path, content> for dependency scanner
}

PipelineResult {
  result               ReviewResult { outcome, summary, findings[] }
  filterBreakdown      { confidence, noise, severity, capped, total }
  scannerDiagnostics   { secretsFound, dependencyVulns }
  reflectionDiagnostics  { dropped, diagnostics[] }
  fingerprints         Map<findingIndex, 16-char hex string>
}
```

---

## Stage 1 — File filtering

**Source:** `src/shared/file-filters.ts`

Strips sections of the diff that match any of the 33 built-in exclusion patterns before any processing begins. Filtering is by basename match (exact name or suffix glob).

**Exclusion patterns:**

```
Lock files:      package-lock.json  yarn.lock  pnpm-lock.yaml  bun.lockb
                 Gemfile.lock  Cargo.lock  poetry.lock  composer.lock  go.sum

Compiled/minified: *.min.js  *.min.css  *.map

Test snapshots:  *.snap

Binary assets:   *.svg  *.png  *.jpg  *.jpeg  *.gif  *.ico  *.webp
Fonts:           *.woff  *.woff2  *.ttf  *.eot
Media:           *.mp3  *.mp4  *.pdf

Archives:        *.zip  *.tar.gz  *.tgz

Generated code:  *.generated.*  *.pb.go  *.pb.ts
```

Additional exclusions from `.openreview.yml` `paths.exclude` are applied at the ReviewRequest level before the pipeline runs.

**Failure:** None. If a diff section header cannot be parsed, the section is kept (safe default).

---

## Stage 2 — Diff preprocessing

**Source:** `src/shared/diff-utils.ts` + `src/shared/diff-formatter.ts`

Two transformations in sequence:

**2a. Character cap (`preTruncateDiff`)**

If the raw diff exceeds the character budget, it is truncated at a clean hunk boundary with a notice appended.

**2b. LLM-friendly format (`formatDiffForLLM`)**

Transforms unified diff into a format optimised for LLM comprehension, inspired by PR-Agent's `__new_hunk__` / `__old_hunk__` pattern.

```
## File: src/auth/login.ts

---new_hunk---
[42]+const result = await db.query(sql, params);
[43] if (!result.rows.length) {
[44]+  throw new AuthError('invalid credentials');
[45] }

---old_hunk---
  -const result = db.querySync(sql);
   if (!result.rows.length) {
  -  return null;
   }
```

- `new_hunk`: added lines tagged `[lineNo]+`, context lines tagged `[lineNo] `
- `old_hunk`: removed lines indented with `  -`, context lines indented with `   `
- Binary files: replaced with `_Binary file, skipped._`
- Rename-only: replaced with `_Renamed, no content changes._`

Controlled by the `enableContextEnrichment` pipeline option (default: `true`). When disabled, raw diff is passed directly to the review engine.

---

## Stage 3 — Context expansion

**Source:** `src/shared/context-expander.ts` + `src/shared/tree-sitter-loader.ts`

Uses `web-tree-sitter` WASM parsers to expand each diff hunk from its raw line range to the boundaries of its enclosing function, method, or class.

**Algorithm:**
1. Load the language-specific grammar (lazy, cached per language)
2. Parse the full file content into an AST
3. DFS to find the **smallest** enclosing node of a recognized type
4. Convert AST byte-offsets back to 1-based line numbers
5. Apply 3× expansion cap: if the enclosing scope is more than 3× the hunk size, center-expand to 3× within the scope

**Recognized enclosing node types:**

```
function_declaration   function_definition   arrow_function
method_definition      function_item (Rust)  method_declaration (Java/C#)
class_declaration      class_definition      impl_item (Rust)
export_statement (TypeScript/JavaScript)
```

**Supported languages:** TypeScript, JavaScript, Python, Rust, Go, Java, C, C++, Ruby, PHP, C# (and more via npm `tree-sitter-<lang>` packages).

**Graceful degradation:** If the grammar is not installed, the parser returns `null`, and hunks pass through unchanged with `expandedRange === originalRange`. The pipeline never crashes due to missing grammars.

---

## Stage 4 — LLM review engine

**Source:** `src/review/review-engine.ts` + `src/review/prompt.ts`

### Prompt structure

The prompt follows an **instruction sandwich** pattern:

```
SYSTEM:
  1. Role: "You are OpenReview, a senior code reviewer..."
  2. Output schema (TypeScript interface — forces structured JSON)
  3. Negative constraints (what NOT to do)
  4. Reasoning guidelines
  5. [optional] Security mode: OWASP Top 10 + CWE directives

USER:
  1. Repo context (name, PR number, head SHA, title, body)
  2. Review policy (.openreview.yml instructions, path rules, limits)
  3. Feedback / repo memory / gotcha patterns
  4. [optional] Codebase index
  5. Changed files list
  6. The formatted diff
  7. Instruction restatement (sandwich closer — improves compliance)
```

**Budget management:** When total chars exceed 500,000, sections are dropped in priority order: codebase index first, repo memory second. The diff and gotchas are always preserved.

**Output contract:**

```typescript
interface ReviewOutput {
  outcome: 'success' | 'neutral';
  summary: string;                     // 2-3 sentence high-level summary
  walkthroughSummary?: string;
  riskSummary?: string;
  prComplexity?: {
    fileCount: number;
    totalAdditions: number;
    totalDeletions: number;
    concernCount: number;
    verdict: string;
  };
  findings: Array<{
    path: string;                      // verbatim from diff header
    line: number;                      // line in new file
    severity: 'critical' | 'high' | 'medium' | 'low' | 'nit';
    confidence: 'high' | 'medium' | 'low';
    title: string;                     // max 80 chars
    body: string;                      // what, why, trigger scenario
    suggestion?: string;
    reproductionSteps?: string;        // required for critical/high
    owaspCategory?: string;            // security mode only
    cweId?: string;                    // security mode only
  }>;
}
```

**Failure modes:**

| Error | Outcome | Findings |
|---|---|---|
| Invalid ReviewRequest | `failure` | `[]` |
| Malformed LLM JSON | `neutral` | `[]` |
| Network / timeout | `failure` | `[]` |

---

## Stages 5 & 6 — Security scanners (parallel with Stage 4)

These run concurrently with the LLM review via `Promise.allSettled`.

**Secret scanner** (`src/security/secret-scanner.ts`)

Regex-based detection of secrets and credentials in the raw diff. Each match becomes a finding with `confidence: 'high'`. Any scanner failure produces an empty array — the pipeline always continues.

**Dependency scanner** (`src/security/dependency-scanner.ts`)

Queries the OSV (Open Source Vulnerabilities) database for advisories affecting packages changed in lockfiles. Only runs when `changedFileContents` and an OSV client are provided. Findings include `fixedVersion` in the body when available.

---

## Stage 5 — Self-reflection

**Source:** `src/review/reflection.ts`

An optional second LLM call that scores each finding for validity and importance on a 0–10 scale.

**Scoring guide used in the reflection prompt:**

| Score | Meaning |
|---|---|
| 0 | Clearly wrong, hallucinated, or already handled in code |
| 0 | Any suggestion to add comments, docstrings, or type annotations |
| 1–3 | Style preference, subjective, or low-confidence guess |
| 4–6 | Possibly valid but uncertain or low-impact |
| 7–8 | Likely valid, meaningful issue with a clear trigger |
| 9–10 | Definitely valid — critical bug or security issue |

**Post-processing:**

1. Findings without a returned score → neutral score equal to threshold (survive, sort below explicit scores)
2. Drop findings with score below `scoreThreshold` (default: **5**)
3. Sort survivors by score descending
4. Cap at `maxFindings` (default: **7**)

**Graceful degradation:** If the LLM call or JSON parsing fails, all original findings are returned (up to `maxFindings`). A diagnostic message is added to `reflectionDiagnostics`.

**Configuration options:**

| Option | Default | Description |
|---|---|---|
| `reflectionScoreThreshold` | `5` | Minimum score to survive |
| `maxFindings` | `7` | Hard cap after sorting |
| `reflectionLLMCall` | — | Required to enable; same interface as the main LLM provider |

---

## Stage 7 — Merge findings

LLM findings and scanner findings are deduplicated and merged:

- Scanner findings are always kept
- LLM findings are dropped if they overlap with a scanner finding on the same `path:line` and their text matches `/secret|credential|password|api.key|token|vulnerability|cve/i`
- Merged array is sorted by severity rank (critical first)

---

## Stage 8 — Quality filter

**Source:** `src/review/quality-filter.ts`

Four sequential gates applied to all merged findings.

### Gate 1: Confidence scoring

```
postingScore = confidenceWeight × severityWeight

Severity weights:   critical=1.0  high=0.85  medium=0.6  low=0.35  nit=0.2
Confidence weights: high=1.0      medium=0.6  low=0.3

If confidence field absent:
  → 0.6 for critical/high severity
  → 0.3 otherwise
```

Findings with `postingScore < 0.3` are dropped. Critical findings skip this gate.

### Gate 2: Noise pattern blocklist

Findings whose title or body match any of these patterns are dropped (critical findings skip):

```
/^consider\s/i
/^you (?:might|may|could|should) (?:want to|consider)/i
/^(?:it would be|it might be) (?:better|good|nice|helpful)/i
/could be (?:improved|refactored|simplified|enhanced)/i
/^add (?:a )?(?:jsdoc|documentation|comment|doc comment)/i
/^missing (?:jsdoc|documentation|comment|doc comment)/i
/^(?:variable|function|method|parameter) (?:name|naming) (?:could|should|might)/i
/^rename \w+ to /i
/^this (?:code |function |method )?(?:is|seems|looks) (?:complex|long|complicated)/i
```

### Gate 3: Severity floor

Drops findings below `minSeverity` (set by `--severity` CLI flag or pipeline option).

### Gate 4: Hard cap

Sorts survivors by severity rank ascending then posting score descending. Takes the first `maxFindings` (default: **7**).

**Return value:** `{ findings, filterBreakdown: { confidence, noise, severity, capped, total } }`

---

## Stage 9 — Fingerprinting

**Source:** `src/review/finding-fingerprint.ts`

Generates a stable 16-char identifier for each final finding:

```
key = [
  finding.path.toLowerCase(),
  finding.severity,
  finding.title.toLowerCase().replace(/\s+/g, ' ').trim()
].join('::')

fingerprint = sha256(key).hex.slice(0, 16)
```

**What changes the fingerprint:** file path, severity level, significant title change.

**What does NOT change the fingerprint:** line number, body text, whitespace differences, LLM paraphrasing.

This means the same logical finding is recognised across force pushes, minor edits, and reworded LLM output. The fingerprints are embedded in the sticky PR comment metadata block for incremental review reconciliation.

---

## Graceful degradation summary

```
Failure point                     Behavior
─────────────────────────────     ─────────────────────────────────────────────
LLM review timeout / error        Build degraded result from scanner findings;
                                  quality filter + fingerprinting still applied
Secret scanner failure            Empty array; pipeline continues
Dependency scanner failure        Empty array; pipeline continues
tree-sitter grammar not found     Hunks pass through unchanged
Reflection LLM call fails         All original findings returned (up to cap)
Reflection JSON parse fails       All original findings returned (up to cap)
Provider returns malformed JSON   outcome: neutral, no findings, degraded summary
Pipeline timeout (360s)           degradedResult built from completed stages only
```

---

## Configuration options (pipeline-level)

| Option | Default | Description |
|---|---|---|
| `timeoutMs` | `360_000` | Pipeline timeout in milliseconds |
| `enableContextEnrichment` | `true` | Enable tree-sitter expansion + LLM diff format |
| `reflectionLLMCall` | — | Second-pass scoring function; reflection disabled if absent |
| `reflectionScoreThreshold` | `5` | Minimum reflection score (0–10) |
| `osvClient` | — | OSV client for dependency scanning; disabled if absent |
| `minSeverity` | — | Minimum severity to include (from `--severity` flag) |
| `maxFindings` | `7` | Hard cap on final findings count |
