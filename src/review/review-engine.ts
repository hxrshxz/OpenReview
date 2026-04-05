import {
  REVIEW_DEGRADED_SUMMARY,
  REVIEW_FAILURE_SUMMARY,
  REVIEW_INVALID_REQUEST_SUMMARY,
  type ReviewDiagnostics,
  type ReviewEngine,
  type ReviewErrorCode,
  type ReviewProvider,
  type ReviewResult,
} from './contracts.js';
import { buildReviewPrompt } from './prompt.js';
import { extractPathsFromDiff, normalizeFindingPaths } from './path-normalizer.js';
import { mergeDiagnostics } from './provider-helpers.js';
import { parseReviewRequest, parseReviewResult, ReviewSchemaError } from './schema.js';

export type {
  PrComplexity,
  ReviewDiagnostics,
  ReviewEngine,
  ReviewFinding,
  ReviewGotchaContext,
  ReviewGotchaEntry,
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

        // Generic message to avoid leaking BYOK credentials from provider errors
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
  errorCode: ReviewErrorCode,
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

export { createConsensusReviewEngine, type ConsensusReviewEngineOptions } from './consensus-engine.js';
