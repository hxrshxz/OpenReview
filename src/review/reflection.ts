import type { ReviewFinding } from './contracts.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A lightweight LLM call abstraction — the pipeline wires this from the provider. */
export type ReflectionLLMCall = (prompt: { system: string; user: string }) => Promise<string>;

export interface ReflectionOptions {
  /** Function that sends a prompt to the LLM and returns the raw text response. */
  readonly llmCall: ReflectionLLMCall;
  /** Minimum score (0-10) for a finding to survive reflection.  @default 5 */
  readonly scoreThreshold?: number;
  /** Hard cap on the number of findings returned.  @default 7 */
  readonly maxFindings?: number;
}

export interface ReflectionResult {
  readonly findings: ReviewFinding[];
  readonly dropped: number;
  readonly reflectionDiagnostics: string[];
}

// ---------------------------------------------------------------------------
// Prompt templates
// ---------------------------------------------------------------------------

const REFLECTION_SYSTEM_PROMPT = `You are evaluating AI-generated code review findings for correctness and importance.

For each finding, output a JSON array of objects with "index" and "score" fields.

Scoring guide (0-10):
- 0: Clearly wrong, hallucinated, or already handled in the code
- 1-3: Style preference, subjective, or low-confidence guess
- 4-6: Possibly valid but uncertain or low-impact
- 7-8: Likely valid, meaningful issue
- 9-10: Definitely valid critical bug or security issue

Rules:
- If a finding suggests adding comments/docstrings/types, score 0
- If the existing code already handles the concern, score 0
- Reserve 8+ for issues with clear trigger scenarios
- An issue that COULD be a problem but you're uncertain → score 3-4
- Score each finding independently

Return ONLY a JSON array. Example: [{"index": 0, "score": 7}, {"index": 1, "score": 2}]`;

const MAX_DIFF_CHARS = 50_000;

function buildUserPrompt(findings: readonly ReviewFinding[], diff: string): string {
  const lines: string[] = [`Here are ${findings.length} findings to evaluate:\n`];

  for (let i = 0; i < findings.length; i++) {
    const f = findings[i]!;
    lines.push(`Finding ${i}:`);
    lines.push(`  Path: ${f.path}`);
    lines.push(`  Line: ${f.line}`);
    lines.push(`  Severity: ${f.severity}`);
    lines.push(`  Title: ${f.title}`);
    lines.push(`  Body: ${f.body}`);
    lines.push('');
  }

  const truncatedDiff = diff.length > MAX_DIFF_CHARS ? diff.slice(0, MAX_DIFF_CHARS) : diff;
  lines.push('Diff context:');
  lines.push(truncatedDiff);
  lines.push('');
  lines.push(`Score each finding 0-10. Return JSON array of {index, score}.`);

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// JSON parsing
// ---------------------------------------------------------------------------

interface ScoreEntry {
  index: number;
  score: number;
}

/**
 * Attempt to extract a JSON array of `{index, score}` objects from the LLM
 * response.  Tolerates markdown fences, leading prose, and trailing text.
 */
function parseScores(raw: string): ScoreEntry[] | null {
  // Strip markdown fences if present
  let text = raw.trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fenceMatch) {
    text = fenceMatch[1]!.trim();
  }

  // Try to locate the outermost JSON array
  const arrayStart = text.indexOf('[');
  const arrayEnd = text.lastIndexOf(']');
  if (arrayStart === -1 || arrayEnd === -1 || arrayEnd <= arrayStart) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(text.slice(arrayStart, arrayEnd + 1));
    if (!Array.isArray(parsed)) return null;

    const entries: ScoreEntry[] = [];
    for (const item of parsed) {
      if (
        typeof item === 'object' &&
        item !== null &&
        'index' in item &&
        'score' in item &&
        typeof (item as Record<string, unknown>).index === 'number' &&
        typeof (item as Record<string, unknown>).score === 'number'
      ) {
        entries.push({
          index: (item as Record<string, unknown>).index as number,
          score: (item as Record<string, unknown>).score as number,
        });
      }
    }

    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Main reflection function
// ---------------------------------------------------------------------------

/**
 * Run a self-reflection pass over review findings.
 *
 * A second LLM call scores each finding 0-10 for correctness and importance.
 * Findings scoring below `scoreThreshold` are dropped.  The remaining findings
 * are sorted by score (descending) and capped at `maxFindings`.
 */
export async function reflectOnFindings(
  findings: readonly ReviewFinding[],
  diff: string,
  options: ReflectionOptions,
): Promise<ReflectionResult> {
  const threshold = options.scoreThreshold ?? 5;
  const maxFindings = options.maxFindings ?? 7;
  const diagnostics: string[] = [];

  // Nothing to reflect on
  if (findings.length === 0) {
    return { findings: [], dropped: 0, reflectionDiagnostics: ['No findings to reflect on.'] };
  }

  // Build prompt and call the LLM
  const userPrompt = buildUserPrompt(findings, diff);
  let rawResponse: string;

  try {
    rawResponse = await options.llmCall({
      system: REFLECTION_SYSTEM_PROMPT,
      user: userPrompt,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    diagnostics.push(`Reflection LLM call failed: ${message}. Returning all findings unchanged.`);
    return {
      findings: findings.slice(0, maxFindings) as ReviewFinding[],
      dropped: Math.max(0, findings.length - maxFindings),
      reflectionDiagnostics: diagnostics,
    };
  }

  // Parse scores
  const scores = parseScores(rawResponse);

  if (!scores) {
    diagnostics.push(
      'Failed to parse reflection scores from LLM response. Returning all findings unchanged.',
    );
    return {
      findings: findings.slice(0, maxFindings) as ReviewFinding[],
      dropped: Math.max(0, findings.length - maxFindings),
      reflectionDiagnostics: diagnostics,
    };
  }

  diagnostics.push(`Parsed ${scores.length} score(s) from reflection response.`);

  // Build a score map (index → score). Findings without a score are kept with
  // a neutral score equal to the threshold so they survive filtering but sort
  // below explicitly-scored items.
  const scoreMap = new Map<number, number>();
  for (const entry of scores) {
    scoreMap.set(entry.index, entry.score);
  }

  // Pair findings with their scores
  const scored = findings.map((finding, idx) => ({
    finding,
    score: scoreMap.get(idx) ?? threshold,
    hadScore: scoreMap.has(idx),
  }));

  // Filter by threshold
  const surviving = scored.filter((s) => s.score >= threshold);
  const droppedCount = findings.length - surviving.length;

  if (droppedCount > 0) {
    diagnostics.push(`Dropped ${droppedCount} finding(s) below score threshold ${threshold}.`);
  }

  // Sort by score descending (higher = more important)
  surviving.sort((a, b) => b.score - a.score);

  // Cap at maxFindings
  const capped = surviving.slice(0, maxFindings);
  const cappedExtra = surviving.length - capped.length;
  if (cappedExtra > 0) {
    diagnostics.push(`Capped output from ${surviving.length} to ${maxFindings} findings.`);
  }

  return {
    findings: capped.map((s) => s.finding) as ReviewFinding[],
    dropped: droppedCount + cappedExtra,
    reflectionDiagnostics: diagnostics,
  };
}
