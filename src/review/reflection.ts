import type { ReviewFinding } from './contracts.js';
import {
  parseVerificationOutcomes as parseVerifierOutcomes,
  verifyFindings,
  type VerificationOutcome,
} from './finding-verifier.js';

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
  readonly verifierFindings?: readonly {
    readonly finding: ReviewFinding;
    readonly outcome: VerificationOutcome['outcome'];
    readonly reason?: string;
    readonly evidence?: string;
  }[];
}

// ---------------------------------------------------------------------------
// JSON parsing
// ---------------------------------------------------------------------------

interface ScoreEntry {
  index: number;
  score: number;
}

export interface ParsedReflectionResponseEntry {
  readonly index: number;
  readonly score: number;
  readonly verificationOutcome?: VerificationOutcome['outcome'];
}

export interface ParseReflectionResponseOptions {
  readonly mode: 'score' | 'verification';
  readonly threshold: number;
  readonly findingCount?: number;
}

function extractJsonArrayTexts(raw: string): string[] {
  // Strip markdown fences if present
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

function parseJsonArray(raw: string): unknown[] | null {
  for (const jsonArrayText of extractJsonArrayTexts(raw)) {
    try {
      const parsed: unknown = JSON.parse(jsonArrayText);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      continue;
    }
  }

  return null;
}

function isScoreEntry(item: unknown): item is ScoreEntry {
  return (
    typeof item === 'object' &&
    item !== null &&
    'index' in item &&
    'score' in item &&
    typeof (item as Record<string, unknown>).index === 'number' &&
    typeof (item as Record<string, unknown>).score === 'number'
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

export function parseVerificationOutcomes(raw: string): VerificationOutcome[] | null {
  return parseVerifierOutcomes(raw);
}

function parseVerificationOutcomesForFindingCount(
  raw: string,
  findingCount?: number,
): VerificationOutcome[] | null {
  return parseVerifierOutcomes(raw, findingCount);
}

export function parseReflectionResponse(
  raw: string,
  options: ParseReflectionResponseOptions,
): ParsedReflectionResponseEntry[] | null {
  if (options.mode === 'score') {
    return parseScores(raw);
  }

  const verifierOutcomes = parseVerificationOutcomesForFindingCount(raw, options.findingCount);
  if (!verifierOutcomes) {
    return null;
  }

  return verifierOutcomes.map((entry) => ({
    index: entry.index,
    score: entry.outcome === 'unsupported' ? options.threshold - 1 : options.threshold,
    verificationOutcome: entry.outcome,
  }));
}

/**
 * Attempt to extract a JSON array of `{index, score}` objects from the LLM
 * response.  Tolerates markdown fences, leading prose, and trailing text.
 */
function parseScores(raw: string): ScoreEntry[] | null {
  for (const jsonArrayText of extractJsonArrayTexts(raw)) {
    try {
      const parsed: unknown = JSON.parse(jsonArrayText);
      if (!Array.isArray(parsed)) {
        continue;
      }
      if (parsed.length === 0) {
        continue;
      }
      if (parsed.every(isScoreEntry)) {
        return parsed;
      }
    } catch {
      continue;
    }
  }

  return null;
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

  const verifierResult = await verifyFindings(findings, diff, { llmCall: options.llmCall });
  diagnostics.push(...verifierResult.diagnostics);

  if (!verifierResult.outcomes) {
    return {
      findings: findings.slice() as ReviewFinding[],
      dropped: 0,
      reflectionDiagnostics: diagnostics,
    };
  }

  const parsedResponse: ParsedReflectionResponseEntry[] = verifierResult.outcomes.map((entry) => ({
    index: entry.index,
    score: entry.outcome === 'unsupported' ? threshold - 1 : threshold,
    verificationOutcome: entry.outcome,
  }));

  // Build a score map (index → score). Findings without a score are kept with
  // a neutral score equal to the threshold so they survive filtering but sort
  // below explicitly-scored items.
  const scoreMap = new Map<number, number>();
  for (const entry of parsedResponse) {
    scoreMap.set(entry.index, entry.score);
  }

  // Pair findings with their scores
  const scored = findings.map((finding, idx) => ({
    finding,
    score: scoreMap.get(idx) ?? threshold,
    hadScore: scoreMap.has(idx),
  }));

  // Filter by threshold while preserving original finding order.
  const surviving = scored.filter((s) => s.score >= threshold);
  const droppedCount = findings.length - surviving.length;

  if (droppedCount > 0) {
    const usedVerifierOutcomes = parsedResponse.some(
      (entry) => entry.verificationOutcome !== undefined,
    );
    diagnostics.push(
      usedVerifierOutcomes
        ? `Dropped ${droppedCount} finding(s) based on verifier outcome.`
        : `Dropped ${droppedCount} finding(s) below score threshold ${threshold}.`,
    );
  }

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
    verifierFindings: capped.map((survivingFinding) => {
      const verifierOutcome = verifierResult.outcomes!.find(
        (entry) => entry.index === findings.indexOf(survivingFinding.finding),
      )!;

      return {
        finding: survivingFinding.finding,
        outcome: verifierOutcome.outcome,
        ...(verifierOutcome.reason !== undefined && { reason: verifierOutcome.reason }),
        ...(verifierOutcome.evidence !== undefined && { evidence: verifierOutcome.evidence }),
      };
    }),
  };
}
