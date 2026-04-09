import {
  REVIEW_DEGRADED_SUMMARY,
  REVIEW_FAILURE_SUMMARY,
  REVIEW_INVALID_REQUEST_SUMMARY,
  type ReviewEngine,
  type ReviewErrorCode,
  type ReviewProvider,
  type ReviewProviderResult,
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
        return createFailureResult(
          provider,
          'REVIEW_REQUEST_INVALID',
          'Review request failed validation',
          REVIEW_INVALID_REQUEST_SUMMARY,
        );
      }

      let trustedDiagnostics:
        | {
            provider?: string;
            model?: string;
            latencyMs?: number;
            usage?: {
              promptTokens?: number;
              completionTokens?: number;
              totalTokens?: number;
            };
            warnings?: string[];
            errorCode?: ReviewErrorCode;
            message?: string;
          }
        | undefined;

      try {
        const prompt = buildReviewPrompt(request);
        const providerResult = (await provider.review({ request, prompt })) as ReviewProviderResult;
        trustedDiagnostics = providerResult.diagnostics
          ? {
              ...(providerResult.diagnostics.provider
                ? { provider: providerResult.diagnostics.provider }
                : {}),
              ...(providerResult.diagnostics.model
                ? { model: providerResult.diagnostics.model }
                : {}),
              ...(typeof providerResult.diagnostics.latencyMs === 'number'
                ? { latencyMs: providerResult.diagnostics.latencyMs }
                : {}),
              ...(providerResult.diagnostics.usage
                ? {
                    usage: {
                      ...(typeof providerResult.diagnostics.usage.promptTokens === 'number'
                        ? { promptTokens: providerResult.diagnostics.usage.promptTokens }
                        : {}),
                      ...(typeof providerResult.diagnostics.usage.completionTokens === 'number'
                        ? { completionTokens: providerResult.diagnostics.usage.completionTokens }
                        : {}),
                      ...(typeof providerResult.diagnostics.usage.totalTokens === 'number'
                        ? { totalTokens: providerResult.diagnostics.usage.totalTokens }
                        : {}),
                    },
                  }
                : {}),
              ...(providerResult.diagnostics.errorCode
                ? { errorCode: providerResult.diagnostics.errorCode }
                : {}),
              ...(providerResult.diagnostics.message
                ? { message: providerResult.diagnostics.message }
                : {}),
              ...(providerResult.diagnostics.warnings
                ? { warnings: [...providerResult.diagnostics.warnings] }
                : {}),
            }
          : undefined;

        const parsed = parseReviewResult(providerResult, trustedDiagnostics);
        const knownPaths = extractPathsFromDiff(request.diff);
        const normalized = normalizeFindingPaths(parsed, knownPaths);

        return withProviderDiagnostics(normalized, provider);
      } catch (error) {
        if (error instanceof ReviewSchemaError && error.code === 'REVIEW_RESULT_INVALID') {
          return createDegradedResult(
            provider,
            'PROVIDER_RESPONSE_INVALID',
            'Provider returned malformed review output',
            trustedDiagnostics,
          );
        }

        // Generic message to avoid leaking BYOK credentials from provider errors
        return createFailureResult(
          provider,
          'PROVIDER_REQUEST_FAILED',
          'Provider request failed',
          REVIEW_FAILURE_SUMMARY,
        );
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
  trustedDiagnostics?: {
    provider?: string;
    model?: string;
    latencyMs?: number;
    usage?: {
      promptTokens?: number;
      completionTokens?: number;
      totalTokens?: number;
    };
    warnings?: string[];
    errorCode?: ReviewErrorCode;
    message?: string;
  },
): ReviewResult {
  const diagnostics = mergeDiagnostics(trustedDiagnostics, {
    provider: provider.name,
    model: provider.model,
    errorCode,
    message,
    warnings: ['Review result did not match the canonical contract'],
  });

  return {
    outcome: 'neutral',
    summary: REVIEW_DEGRADED_SUMMARY,
    findings: [],
    ...(diagnostics ? { diagnostics } : {}),
  };
}

function withProviderDiagnostics(result: ReviewResult, provider: ReviewProvider): ReviewResult {
  const diagnostics = mergeDiagnostics(result.diagnostics, {
    provider: provider.name,
    model: provider.model,
  });

  return diagnostics ? { ...result, diagnostics } : result;
}

export {
  createConsensusReviewEngine,
  type ConsensusReviewEngineOptions,
} from './consensus-engine.js';
