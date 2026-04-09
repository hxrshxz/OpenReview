import type { ReviewFinding } from './contracts.js';

export type FindingVerifierLLMCall = (prompt: { system: string; user: string }) => Promise<string>;

export type VerificationOutcome =
  | { index: number; outcome: 'supported'; reason?: string; evidence?: string }
  | { index: number; outcome: 'unsupported'; reason?: string; evidence?: string }
  | { index: number; outcome: 'insufficient_evidence'; reason?: string; evidence?: string };

export interface FindingVerifierOptions {
  readonly llmCall: FindingVerifierLLMCall;
}

export interface FindingVerifierResult {
  readonly outcomes: readonly VerificationOutcome[] | null;
  readonly diagnostics: readonly string[];
}

function buildOutcomeDiagnostics(outcomes: readonly VerificationOutcome[]): string[] {
  let supported = 0;
  let unsupported = 0;
  let insufficientEvidence = 0;

  for (const outcome of outcomes) {
    if (outcome.outcome === 'supported') {
      supported += 1;
    } else if (outcome.outcome === 'unsupported') {
      unsupported += 1;
    } else {
      insufficientEvidence += 1;
    }
  }

  const diagnostics = [
    `Verifier outcome summary: ${supported} supported, ${unsupported} unsupported, ${insufficientEvidence} insufficient_evidence.`,
  ];

  for (const outcome of outcomes) {
    if (!outcome.reason && !outcome.evidence) {
      continue;
    }

    const parts: string[] = [];
    if (outcome.reason) {
      parts.push(outcome.reason);
    }
    if (outcome.evidence) {
      parts.push(`evidence: ${outcome.evidence}`);
    }
    diagnostics.push(`Finding ${outcome.index} verifier ${outcome.outcome}: ${parts.join(' | ')}`);
  }

  return diagnostics;
}

const FINDING_VERIFIER_SYSTEM_PROMPT = `You are verifying AI-generated code review findings against the provided diff.

For each finding, return a JSON array of objects with:
- index: the finding index
- outcome: one of "supported", "unsupported", or "insufficient_evidence"
- optional reason: terse explanation
- optional evidence: short quoted snippet or concrete cue from the diff

Decision guide:
- supported: the diff clearly supports the claim
- unsupported: the claim is contradicted by the diff or clearly not present
- insufficient_evidence: the claim is plausible, but the diff does not prove it

Rules:
- Judge each finding independently
- Prefer unsupported over insufficient_evidence when the diff clearly disproves the claim
- Keep reason/evidence terse; diagnostics only

Return ONLY a JSON array.`;

const MAX_DIFF_CHARS = 50_000;

function buildVerifierUserPrompt(findings: readonly ReviewFinding[], diff: string): string {
  const lines: string[] = [`Here are ${findings.length} findings to verify:\n`];

  for (let i = 0; i < findings.length; i++) {
    const finding = findings[i]!;
    lines.push(`Finding ${i}:`);
    lines.push(`  Path: ${finding.path}`);
    lines.push(`  Line: ${finding.line}`);
    lines.push(`  Severity: ${finding.severity}`);
    lines.push(`  Title: ${finding.title}`);
    lines.push(`  Body: ${finding.body}`);
    lines.push('');
  }

  lines.push('Diff context:');
  lines.push(diff.length > MAX_DIFF_CHARS ? diff.slice(0, MAX_DIFF_CHARS) : diff);
  lines.push('');
  lines.push(
    'Return JSON array of {index, outcome, reason?, evidence?} using supported, unsupported, or insufficient_evidence.',
  );

  return lines.join('\n');
}

function extractJsonArrayTexts(raw: string): string[] {
  let text = raw.trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fenceMatch) {
    text = fenceMatch[1]!.trim();
  }

  const candidates: string[] = [];

  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '[') {
      continue;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let end = start; end < text.length; end++) {
      const char = text[end]!;

      if (inString) {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (char === '\\') {
          escaped = true;
          continue;
        }
        if (char === '"') {
          inString = false;
        }
        continue;
      }

      if (char === '"') {
        inString = true;
        continue;
      }

      if (char === '[') {
        depth += 1;
        continue;
      }

      if (char === ']') {
        depth -= 1;
        if (depth === 0) {
          candidates.push(text.slice(start, end + 1));
          break;
        }
      }
    }
  }

  return candidates;
}

function isVerificationOutcome(item: unknown): item is VerificationOutcome {
  if (typeof item !== 'object' || item === null) {
    return false;
  }

  const record = item as Record<string, unknown>;
  const outcome = record.outcome;

  return (
    typeof record.index === 'number' &&
    (outcome === 'supported' || outcome === 'unsupported' || outcome === 'insufficient_evidence') &&
    (record.reason === undefined || typeof record.reason === 'string') &&
    (record.evidence === undefined || typeof record.evidence === 'string')
  );
}

function hasUniqueValidIndices(
  entries: readonly { index: number }[],
  findingCount?: number,
): boolean {
  const seen = new Set<number>();
  for (const entry of entries) {
    if (!Number.isInteger(entry.index) || entry.index < 0) {
      return false;
    }
    if (findingCount !== undefined && entry.index >= findingCount) {
      return false;
    }
    if (seen.has(entry.index)) {
      return false;
    }
    seen.add(entry.index);
  }
  return true;
}

function coversAllFindings(entries: readonly { index: number }[], findingCount?: number): boolean {
  if (findingCount === undefined) {
    return true;
  }

  return entries.length === findingCount;
}

export function parseVerificationOutcomes(
  raw: string,
  findingCount?: number,
): VerificationOutcome[] | null {
  for (const jsonArrayText of extractJsonArrayTexts(raw)) {
    try {
      const parsed: unknown = JSON.parse(jsonArrayText);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        continue;
      }

      if (
        parsed.every(isVerificationOutcome) &&
        hasUniqueValidIndices(parsed, findingCount) &&
        coversAllFindings(parsed, findingCount)
      ) {
        return parsed;
      }
    } catch {
      continue;
    }
  }

  return null;
}

export async function verifyFindings(
  findings: readonly ReviewFinding[],
  diff: string,
  options: FindingVerifierOptions,
): Promise<FindingVerifierResult> {
  try {
    const rawResponse = await options.llmCall({
      system: FINDING_VERIFIER_SYSTEM_PROMPT,
      user: buildVerifierUserPrompt(findings, diff),
    });

    const outcomes = parseVerificationOutcomes(rawResponse, findings.length);
    if (!outcomes) {
      return {
        outcomes: null,
        diagnostics: [
          'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
        ],
      };
    }

    return {
      outcomes,
      diagnostics: [
        `Parsed ${outcomes.length} verifier outcome(s) from reflection response.`,
        ...buildOutcomeDiagnostics(outcomes),
      ],
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      outcomes: null,
      diagnostics: [`Reflection LLM call failed: ${message}. Returning all findings unchanged.`],
    };
  }
}
