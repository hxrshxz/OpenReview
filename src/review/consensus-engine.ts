import type {
  ReviewDiagnostics,
  ReviewEngine,
  ReviewFinding,
  ReviewResult,
  ReviewUsage,
} from './contracts.js';

export interface ConsensusReviewEngineOptions {
  readonly engine: ReviewEngine;
  readonly passCount: number;
  readonly threshold: number;
}

export function createConsensusReviewEngine(options: ConsensusReviewEngineOptions): ReviewEngine {
  const { engine, passCount, threshold } = options;

  if (passCount < 1) {
    throw new Error('Consensus passCount must be >= 1');
  }
  if (threshold <= 0 || threshold > 1) {
    throw new Error('Consensus threshold must be > 0 and <= 1');
  }

  return {
    async review(request: unknown): Promise<ReviewResult> {
      const results = await collectPasses(engine, request, passCount);

      if (results.length === 0) {
        return createAllPassesFailedResult();
      }

      const allFindings = results.flatMap((r) => r.findings);
      const grouped = groupByFingerprint(allFindings);
      const survivingFindings = filterByThreshold(grouped, results.length, threshold);
      const resolvedFindings = resolveFindings(survivingFindings, results);
      const mergedDiagnostics = mergeDiagnosticsAcrossPasses(results, resolvedFindings.length, allFindings.length, passCount, threshold);

      const lastResult = results[results.length - 1]!;
      const allNeutral = results.every((r) => r.outcome === 'neutral');
      const outcome = allNeutral && resolvedFindings.length === 0 ? 'neutral' : resolvedFindings.length > 0 ? 'success' : 'neutral';

      return {
        outcome,
        summary: lastResult.summary,
        findings: resolvedFindings,
        ...(lastResult.walkthroughSummary ? { walkthroughSummary: lastResult.walkthroughSummary } : {}),
        ...(lastResult.riskSummary ? { riskSummary: lastResult.riskSummary } : {}),
        ...(lastResult.prComplexity ? { prComplexity: lastResult.prComplexity } : {}),
        ...(mergedDiagnostics ? { diagnostics: mergedDiagnostics } : {}),
      };
    },
  };
}

async function collectPasses(engine: ReviewEngine, request: unknown, passCount: number): Promise<readonly ReviewResult[]> {
  const promises = Array.from({ length: passCount }, () =>
    engine.review(request)
  );

  const settled = await Promise.allSettled(promises);
  const results: ReviewResult[] = [];
  const errors: string[] = [];

  for (const result of settled) {
    if (result.status === 'fulfilled') {
      results.push(result.value);
    } else {
      errors.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
    }
  }

  if (errors.length > 0) {
    // Attach error info to the last successful result's diagnostics if available
    // so callers have visibility into partial failures
    const warningMsg = `Consensus: ${errors.length}/${passCount} passes failed: ${errors.join('; ')}`;
    if (results.length > 0 && results[results.length - 1]!.diagnostics) {
      const lastResult = results[results.length - 1]!;
      const existingWarnings = lastResult.diagnostics?.warnings ?? [];
      const updatedDiagnostics = {
        ...lastResult.diagnostics,
        warnings: [...existingWarnings, warningMsg],
      };
      results[results.length - 1] = { ...lastResult, diagnostics: updatedDiagnostics };
    }
  }

  return results;
}

function fingerprintFinding(finding: ReviewFinding): string {
  const normalizedTitle = finding.title.toLowerCase().trim();
  return `${finding.path}:${finding.line}:${normalizedTitle}`;
}

function groupByFingerprint(findings: readonly ReviewFinding[]): Map<string, readonly ReviewFinding[]> {
  const groups = new Map<string, ReviewFinding[]>();

  for (const finding of findings) {
    const fp = fingerprintFinding(finding);
    const existing = groups.get(fp);

    if (existing) {
      existing.push(finding);
    } else {
      groups.set(fp, [finding]);
    }
  }

  return groups;
}

function filterByThreshold(
  grouped: Map<string, readonly ReviewFinding[]>,
  totalPasses: number,
  threshold: number,
): Map<string, readonly ReviewFinding[]> {
  const surviving = new Map<string, readonly ReviewFinding[]>();

  for (const [fp, findings] of grouped) {
    const passCount = countDistinctPasses(findings, totalPasses);

    if (passCount / totalPasses >= threshold) {
      surviving.set(fp, findings);
    }
  }

  return surviving;
}

function countDistinctPasses(findings: readonly ReviewFinding[], _totalPasses: number): number {
  // Each pass contributes at most one finding per fingerprint.
  // Since groupByFingerprint groups across all passes, the length
  // of the array equals the number of passes that produced this finding.
  return findings.length;
}

function resolveFindings(
  surviving: Map<string, readonly ReviewFinding[]>,
  results: readonly ReviewResult[],
): readonly ReviewFinding[] {
  const resolved: ReviewFinding[] = [];

  for (const [fp, candidates] of surviving) {
    const latest = pickLatestPassVersion(fp, results);
    const fallback = candidates[candidates.length - 1];
    const finding = latest ?? fallback;

    if (finding) {
      resolved.push(finding);
    }
  }

  return resolved;
}

function pickLatestPassVersion(fingerprint: string, results: readonly ReviewResult[]): ReviewFinding | undefined {
  // Walk passes in reverse to find the most recent version
  for (let i = results.length - 1; i >= 0; i--) {
    const pass = results[i];

    if (!pass) {
      continue;
    }

    const match = pass.findings.find((f) => fingerprintFinding(f) === fingerprint);

    if (match) {
      return match;
    }
  }

  return undefined;
}

function mergeDiagnosticsAcrossPasses(
  results: readonly ReviewResult[],
  keptCount: number,
  totalCount: number,
  passCount: number,
  threshold: number,
): ReviewDiagnostics | undefined {
  const allDiagnostics = results.map((r) => r.diagnostics).filter((d): d is ReviewDiagnostics => d !== undefined);

  if (allDiagnostics.length === 0) {
    const consensusWarning = formatConsensusWarning(keptCount, totalCount, passCount, threshold);
    return { warnings: [consensusWarning] };
  }

  const lastDiag = allDiagnostics[allDiagnostics.length - 1];
  const provider = lastDiag?.provider;
  const model = lastDiag?.model;
  const latencyMs = maxLatency(allDiagnostics);
  const usage = sumUsage(allDiagnostics);
  const allWarnings = collectWarnings(allDiagnostics);
  const consensusWarning = formatConsensusWarning(keptCount, totalCount, passCount, threshold);
  const warnings = [...allWarnings, consensusWarning];

  const merged: ReviewDiagnostics = {
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(typeof latencyMs === 'number' ? { latencyMs } : {}),
    ...(usage ? { usage } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  return Object.keys(merged).length === 0 ? undefined : merged;
}

function maxLatency(diagnostics: readonly ReviewDiagnostics[]): number | undefined {
  const latencies = diagnostics.map((d) => d.latencyMs).filter((l): l is number => typeof l === 'number');
  return latencies.length > 0 ? Math.max(...latencies) : undefined;
}

function sumUsage(diagnostics: readonly ReviewDiagnostics[]): ReviewUsage | undefined {
  const usages = diagnostics.map((d) => d.usage).filter((u): u is ReviewUsage => u !== undefined);

  if (usages.length === 0) {
    return undefined;
  }

  const promptTokens = sumOptional(usages.map((u) => u.promptTokens));
  const completionTokens = sumOptional(usages.map((u) => u.completionTokens));
  const totalTokens = sumOptional(usages.map((u) => u.totalTokens));

  const result: ReviewUsage = {
    ...(typeof promptTokens === 'number' ? { promptTokens } : {}),
    ...(typeof completionTokens === 'number' ? { completionTokens } : {}),
    ...(typeof totalTokens === 'number' ? { totalTokens } : {}),
  };

  return Object.keys(result).length === 0 ? undefined : result;
}

function sumOptional(values: readonly (number | undefined)[]): number | undefined {
  const defined = values.filter((v): v is number => typeof v === 'number');
  return defined.length > 0 ? defined.reduce((a, b) => a + b, 0) : undefined;
}

function collectWarnings(diagnostics: readonly ReviewDiagnostics[]): readonly string[] {
  const seen = new Set<string>();
  const warnings: string[] = [];

  for (const d of diagnostics) {
    for (const w of d.warnings ?? []) {
      if (!seen.has(w)) {
        seen.add(w);
        warnings.push(w);
      }
    }
  }

  return warnings;
}

function formatConsensusWarning(keptCount: number, totalCount: number, passCount: number, threshold: number): string {
  return `Consensus: ${keptCount}/${totalCount} findings survived ${passCount}-pass filter (threshold: ${threshold})`;
}

function createAllPassesFailedResult(): ReviewResult {
  return {
    outcome: 'failure',
    summary: 'OpenReview could not complete the review.',
    findings: [],
    diagnostics: {
      errorCode: 'PROVIDER_REQUEST_FAILED',
      message: 'All consensus review passes failed',
      warnings: ['All review passes failed during consensus review'],
    },
  };
}
