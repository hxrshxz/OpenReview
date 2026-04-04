import {
  REVIEW_DEGRADED_SUMMARY,
  REVIEW_FAILURE_SUMMARY,
  REVIEW_INVALID_REQUEST_SUMMARY,
  type ReviewDiagnostics,
  type ReviewEngine,
  type ReviewProvider,
  type ReviewResult,
} from './contracts.js';
import { buildReviewPrompt } from './prompt.js';
import { extractPathsFromDiff, normalizeFindingPaths } from './path-normalizer.js';
import { parseReviewRequest, parseReviewResult, ReviewSchemaError } from './schema.js';

export type {
  PrComplexity,
  ReviewDiagnostics,
  ReviewEngine,
  ReviewFinding,
  ReviewMemoryContext,
  ReviewPrompt,
  ReviewProvider,
  ReviewProviderInput,
  ReviewRequest,
  ReviewRequestFile,
  ReviewResult,
  ReviewUsage,
} from './contracts.js';

export { severityRank } from './contracts.js';

export function createReviewEngine(provider: ReviewProvider): ReviewEngine {
  return {
    async review(requestInput: unknown): Promise<ReviewResult> {
      const request = validateRequest(requestInput);

      if (!request) {
        return createFailureResult(provider, 'REVIEW_REQUEST_INVALID', 'Review request failed validation', REVIEW_INVALID_REQUEST_SUMMARY);
      }

      try {
        const prompt = buildReviewPrompt(request);
        const providerResult = await provider.review({ request, prompt });
        const parsed = parseReviewResult(providerResult);
        const knownPaths = extractPathsFromDiff(request.diff);
        const normalized = normalizeFindingPaths(parsed, knownPaths);

        return withProviderDiagnostics(normalized, provider);
      } catch (error) {
        if (error instanceof ReviewSchemaError && error.code === 'REVIEW_RESULT_INVALID') {
          return createDegradedResult(provider, 'PROVIDER_RESPONSE_INVALID', 'Provider returned malformed review output');
        }

        return createFailureResult(provider, 'PROVIDER_REQUEST_FAILED', 'Provider request failed', REVIEW_FAILURE_SUMMARY);
      }
    },
  };
}

function validateRequest(requestInput: unknown) {
  try {
    return parseReviewRequest(requestInput);
  } catch (error) {
    if (error instanceof ReviewSchemaError && error.code === 'REVIEW_REQUEST_INVALID') {
      return null;
    }

    throw error;
  }
}

function createFailureResult(
  provider: ReviewProvider,
  errorCode: 'REVIEW_REQUEST_INVALID' | 'PROVIDER_REQUEST_FAILED',
  message: string,
  summary: string,
): ReviewResult {
  return {
    outcome: 'failure',
    summary,
    findings: [],
    diagnostics: {
      provider: provider.name,
      model: provider.model,
      errorCode,
      message,
    },
  };
}

function createDegradedResult(
  provider: ReviewProvider,
  errorCode: 'PROVIDER_RESPONSE_INVALID',
  message: string,
): ReviewResult {
  return {
    outcome: 'neutral',
    summary: REVIEW_DEGRADED_SUMMARY,
    findings: [],
    diagnostics: {
      provider: provider.name,
      model: provider.model,
      errorCode,
      message,
      warnings: ['Review result did not match the canonical contract'],
    },
  };
}

function withProviderDiagnostics(result: ReviewResult, provider: ReviewProvider): ReviewResult {
  const diagnostics = mergeDiagnostics(result.diagnostics, {
    provider: provider.name,
    model: provider.model,
  });

  return diagnostics ? { ...result, diagnostics } : result;
}

function mergeDiagnostics(base: ReviewDiagnostics | undefined, extra: ReviewDiagnostics | undefined): ReviewDiagnostics | undefined {
  if (!base && !extra) {
    return undefined;
  }

  const provider = extra?.provider ?? base?.provider;
  const model = extra?.model ?? base?.model;
  const latencyMs = extra?.latencyMs ?? base?.latencyMs;
  const usage = extra?.usage ?? base?.usage;
  const errorCode = extra?.errorCode ?? base?.errorCode;
  const message = extra?.message ?? base?.message;
  const warnings = [...new Set([...(base?.warnings ?? []), ...(extra?.warnings ?? [])])];

  const merged: ReviewDiagnostics = {
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(typeof latencyMs === 'number' ? { latencyMs } : {}),
    ...(usage ? { usage } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(message ? { message } : {}),
  };

  return Object.keys(merged).length === 0 ? undefined : merged;
}

export { createConsensusReviewEngine, type ConsensusReviewEngineOptions } from './consensus-engine.js';
