import { describe, expect, it, vi } from 'vitest';

import {
  REVIEW_OUTPUT_CONTRACT,
  compileAnthropicToolInputSchema,
  compileGeminiResponseSchema,
  compileOpenAIJsonSchema,
} from '../../src/review/output-contract.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import { createReviewEngine, type ReviewRequest } from '../../src/review/review-engine.js';
import { reviewResultSchema, reviewFindingSchema } from '../../src/review/schema.js';
import type { PipelineDiagnostics } from '../../src/review/contracts.js';
import { applyQualityFilter } from '../../src/review/quality-filter.js';

const reviewRequest: ReviewRequest = {
  repository: 'octo-org/openreview-fixtures',
  pullRequestNumber: 42,
  headSha: 'abc123def456',
  title: 'Tighten webhook signature verification',
  body: 'Adds stricter signature checks before scheduling reviews.',
  diff: [
    'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
    'index 1111111..2222222 100644',
    '--- a/src/github/webhook-handler.ts',
    '+++ b/src/github/webhook-handler.ts',
    '@@ -1,2 +1,4 @@',
    '-verify(signature)',
    '+verifySignature(signature, rawBody)',
    '+scheduleReview(rawBody)',
  ].join('\n'),
};

describe('review-engine slice contract', () => {
  it('builds prompts from the shared canonical review contract', () => {
    const prompt = buildReviewPrompt(reviewRequest);

    expect(prompt).toMatchObject({
      responseSchema: REVIEW_OUTPUT_CONTRACT,
      structuredOutput: {
        openai: compileOpenAIJsonSchema(),
        anthropic: compileAnthropicToolInputSchema(),
        gemini: compileGeminiResponseSchema(),
      },
    });
    expect(prompt.user).toContain(
      'Changed file paths (use EXACTLY these strings in finding.path, verbatim):\nsrc/github/webhook-handler.ts',
    );
  });

  it('returns canonical bug/risk findings for a normalized review request', async () => {
    const provider = {
      name: 'stub-provider',
      model: 'stub-model',
      review: vi.fn().mockResolvedValue({
        outcome: 'success',
        summary: 'Found one high-risk issue in the webhook path.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'high',
            title: 'Signature validation can be bypassed',
            body: 'The review engine should surface canonical findings with file and line context.',
          },
        ],
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'success',
      summary: 'Found one high-risk issue in the webhook path.',
      findings: [
        {
          path: 'src/github/webhook-handler.ts',
          line: 27,
          severity: 'high',
          title: 'Signature validation can be bypassed',
          body: 'The review engine should surface canonical findings with file and line context.',
        },
      ],
      diagnostics: {
        provider: 'stub-provider',
        model: 'stub-model',
      },
    });

    expect(provider.review).toHaveBeenCalledWith({
      request: reviewRequest,
      prompt: expect.objectContaining({
        responseSchema: expect.stringContaining('The output must be valid JSON'),
        structuredOutput: {
          openai: compileOpenAIJsonSchema(),
          anthropic: compileAnthropicToolInputSchema(),
          gemini: compileGeminiResponseSchema(),
        },
        system: expect.stringContaining('focused on high-signal bug and risk detection'),
        user: expect.stringContaining(reviewRequest.diff),
      }),
    });
  });

  it('preserves trusted provider diagnostics across the success parse path', async () => {
    const provider = {
      name: 'stub-provider',
      model: 'stub-model',
      review: vi.fn().mockResolvedValue({
        outcome: 'success',
        summary: 'Found one issue and emitted provider diagnostics.',
        findings: [
          {
            path: 'src/github/webhook-handler.ts',
            line: 27,
            severity: 'high',
            title: 'Signature validation can be bypassed',
            body: 'The review engine should preserve trusted diagnostics through reparsing.',
          },
        ],
        diagnostics: {
          provider: 'model-authored-provider',
          model: 'model-authored-model',
          latencyMs: 9999,
          usage: {
            promptTokens: 999,
            completionTokens: 999,
            totalTokens: 1998,
          },
          warnings: ['model-authored warning'],
        },
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result.diagnostics).toEqual({
      provider: 'stub-provider',
      model: 'stub-model',
      latencyMs: 9999,
      usage: {
        promptTokens: 999,
        completionTokens: 999,
        totalTokens: 1998,
      },
      warnings: ['model-authored warning'],
    });
  });

  it('fails closed when the request payload is invalid and never calls the provider', async () => {
    const provider = {
      name: 'stub-provider',
      model: 'stub-model',
      review: vi.fn(),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review({
      ...reviewRequest,
      diff: '',
    });

    expect(result).toEqual({
      outcome: 'failure',
      summary: 'OpenReview could not review the pull request payload.',
      findings: [],
      diagnostics: {
        provider: 'stub-provider',
        model: 'stub-model',
        errorCode: 'REVIEW_REQUEST_INVALID',
        message: 'Review request failed validation',
      },
    });
    expect(provider.review).not.toHaveBeenCalled();
  });

  it('redacts provider failures into stable diagnostics without leaking BYOK credentials', async () => {
    const provider = {
      name: 'openrouter',
      model: 'openrouter/test-model',
      review: vi.fn().mockRejectedValue(new Error('401 from OpenRouter for or-test-secret')),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'failure',
      summary: 'OpenReview could not complete the review.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: 'openrouter/test-model',
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'Provider request failed',
      },
    });
    expect(JSON.stringify(result)).not.toContain('or-test-secret');
  });

  it('preserves real provider failure results with runtime diagnostics', async () => {
    const provider = {
      name: 'openrouter',
      model: 'openrouter/test-model',
      review: vi.fn().mockResolvedValue({
        outcome: 'failure',
        summary: 'OpenReview could not authenticate with the provider.',
        findings: [],
        diagnostics: {
          errorCode: 'PROVIDER_AUTH_FAILED',
          message: 'Provider authentication failed',
          warnings: ['provider rejected the API key'],
        },
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'failure',
      summary: 'OpenReview could not authenticate with the provider.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: 'openrouter/test-model',
        errorCode: 'PROVIDER_AUTH_FAILED',
        message: 'Provider authentication failed',
        warnings: ['provider rejected the API key'],
      },
    });
  });

  it('degrades malformed provider output into a neutral review result with diagnostics', async () => {
    const provider = {
      name: 'openrouter',
      model: 'openrouter/test-model',
      review: vi.fn().mockResolvedValue({
        summary: 'Missing canonical fields',
        findings: [],
        diagnostics: {
          provider: 'model-authored-provider',
          model: 'model-authored-model',
          latencyMs: 321,
          usage: {
            promptTokens: 12,
            completionTokens: 8,
            totalTokens: 20,
          },
          warnings: ['provider emitted malformed JSON'],
        },
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'neutral',
      summary: 'OpenReview completed with degraded provider output.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: 'openrouter/test-model',
        latencyMs: 321,
        usage: {
          promptTokens: 12,
          completionTokens: 8,
          totalTokens: 20,
        },
        errorCode: 'PROVIDER_RESPONSE_INVALID',
        message: 'Provider returned malformed review output',
        warnings: [
          'provider emitted malformed JSON',
          'Review result did not match the canonical contract',
        ],
      },
    });
  });

  it('preserves direct runtime failure outcomes from the provider result path', async () => {
    const provider = {
      name: 'openrouter',
      model: 'openrouter/test-model',
      review: vi.fn().mockResolvedValue({
        outcome: 'failure',
        summary: 'The model wants the engine to fail closed.',
        findings: [],
        diagnostics: {
          latencyMs: 222,
          warnings: ['provider emitted runtime-only failure outcome'],
        },
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    expect(result).toEqual({
      outcome: 'failure',
      summary: 'The model wants the engine to fail closed.',
      findings: [],
      diagnostics: {
        provider: 'openrouter',
        model: 'openrouter/test-model',
        latencyMs: 222,
        warnings: ['provider emitted runtime-only failure outcome'],
      },
    });
  });
});

// ---------------------------------------------------------------------------
// Schema compatibility tests (Task 11)
// ---------------------------------------------------------------------------

describe('schema compatibility boundaries', () => {
  it('provider ReviewResult without verifier-only fields still parses successfully', () => {
    // Minimal provider output — no verifier fields, no pipeline diagnostics
    const providerResult = {
      outcome: 'success',
      summary: 'Review complete with no issues.',
      findings: [
        {
          path: 'src/main.ts',
          line: 10,
          severity: 'high',
          title: 'Null check missing',
          body: 'Potential null dereference at line 10.',
        },
      ],
    };

    const parsed = reviewResultSchema.safeParse(providerResult);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.findings).toHaveLength(1);
      expect(parsed.data.outcome).toBe('success');
    }
  });

  it('provider ReviewResult with all optional fields parses successfully', () => {
    const fullResult = {
      outcome: 'success',
      summary: 'Full review complete.',
      walkthroughSummary: 'This PR changes auth flow.',
      riskSummary: 'Low risk — minor refactor.',
      prComplexity: {
        fileCount: 3,
        totalAdditions: 50,
        totalDeletions: 10,
        concernCount: 1,
        verdict: 'Well-scoped change.',
      },
      findings: [
        {
          path: 'src/auth.ts',
          line: 42,
          severity: 'critical',
          title: 'SQL injection',
          body: 'Unsanitized input.',
          confidence: 'high',
          suggestion: 'Use parameterized queries.',
          reproductionSteps: 'Send single quote in username.',
          owaspCategory: 'A03:2021',
          cweId: 'CWE-89',
        },
      ],
      diagnostics: {
        provider: 'openai',
        model: 'gpt-4o',
        latencyMs: 1500,
        usage: { promptTokens: 1000, completionTokens: 500, totalTokens: 1500 },
      },
    };

    const parsed = reviewResultSchema.safeParse(fullResult);
    expect(parsed.success).toBe(true);
  });

  it('PipelineDiagnostics fields do not leak into provider schema validation', () => {
    // Provider result with pipeline-only fields mixed in should still parse
    // (Zod strips unknown fields by default)
    const resultWithPipelineFields = {
      outcome: 'success',
      summary: 'Review done.',
      findings: [],
      // These are pipeline-internal fields — they should NOT cause validation failure
      verifierOutcomes: { supported: 1, unsupported: 0, skipped: 0, error: 0 },
      suppressionBreakdown: {
        blocklist: 0,
        qualityFilter: 0,
        actionability_gate: 0,
        evidence_gate: 0,
        reflection: 0,
        dedup: 0,
        historical: 0,
        reranker: 0,
      },
      publicationBudget: { total: 5, selected: 3, overflow: 2 },
    };

    const parsed = reviewResultSchema.safeParse(resultWithPipelineFields);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      // Pipeline fields should be stripped — not present in parsed output
      expect((parsed.data as Record<string, unknown>)['verifierOutcomes']).toBeUndefined();
      expect((parsed.data as Record<string, unknown>)['suppressionBreakdown']).toBeUndefined();
      expect((parsed.data as Record<string, unknown>)['publicationBudget']).toBeUndefined();
    }
  });

  it('engine degraded output still produces canonical shape', async () => {
    const provider = {
      name: 'stub-provider',
      model: 'stub-model',
      review: vi.fn().mockResolvedValue({
        summary: 'Missing canonical outcome field',
        findings: [],
      }),
    };

    const engine = createReviewEngine(provider);
    const result = await engine.review(reviewRequest);

    // Degraded output should produce a valid ReviewResult
    expect(result.outcome).toBe('neutral');
    expect(result.summary).toContain('degraded');
    expect(result.findings).toEqual([]);
    expect(result.diagnostics?.errorCode).toBe('PROVIDER_RESPONSE_INVALID');
  });

  it('quality filter with no pipeline context still works (backward compat)', () => {
    const findings = [
      {
        path: 'src/app.ts',
        line: 10,
        severity: 'high' as const,
        title: 'Real bug',
        body: 'A real `bug` in the changed code.',
        confidence: 'high' as const,
      },
    ];

    // No thresholds, no changedPaths, no verifierStatuses — fully default
    const result = applyQualityFilter(findings);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.title).toBe('Real bug');
    expect(result.filtered).toBe(0);
  });

  it('quality filter with empty options produces consistent breakdown', () => {
    const findings = [
      {
        path: 'src/a.ts',
        line: 1,
        severity: 'medium' as const,
        title: 'Consider improving code',
        body: 'This code could benefit from refactoring.',
        confidence: 'low' as const,
      },
    ];

    const result = applyQualityFilter(findings, {});

    // The breakdown fields should all be present and consistent
    expect(result.filterBreakdown).toHaveProperty('confidence');
    expect(result.filterBreakdown).toHaveProperty('noise');
    expect(result.filterBreakdown).toHaveProperty('actionability');
    expect(result.filterBreakdown).toHaveProperty('evidence');
    expect(result.filterBreakdown).toHaveProperty('severity');
    expect(result.filterBreakdown).toHaveProperty('capped');

    const total =
      result.filterBreakdown.confidence +
      result.filterBreakdown.noise +
      result.filterBreakdown.actionability +
      result.filterBreakdown.evidence +
      result.filterBreakdown.severity +
      result.filterBreakdown.capped;
    expect(total).toBe(result.filtered);
  });

  it('finding schema rejects pipeline-only fields that are not part of the provider contract', () => {
    const findingWithPipelineFields = {
      path: 'src/main.ts',
      line: 10,
      severity: 'high',
      title: 'Bug',
      body: 'A bug.',
      // These are NOT part of ReviewFinding and should be stripped
      verifierOutcome: 'supported',
      pTruePositive: 0.85,
      clusterId: 'cluster-1',
    };

    const parsed = reviewFindingSchema.safeParse(findingWithPipelineFields);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      // Extra fields stripped
      expect((parsed.data as Record<string, unknown>)['verifierOutcome']).toBeUndefined();
      expect((parsed.data as Record<string, unknown>)['pTruePositive']).toBeUndefined();
      expect((parsed.data as Record<string, unknown>)['clusterId']).toBeUndefined();
    }
  });

  it('PipelineDiagnostics type has correct shape for all suppression stages', () => {
    // Type-level test — if this compiles, the shape is correct
    const diag: PipelineDiagnostics = {
      verifierOutcomes: { supported: 1, unsupported: 2, skipped: 3, error: 0 },
      suppressionBreakdown: {
        blocklist: 1,
        qualityFilter: 2,
        actionability_gate: 3,
        evidence_gate: 4,
        reflection: 5,
        dedup: 6,
        historical: 7,
        reranker: 0,
      },
      publicationBudget: { total: 10, selected: 5, overflow: 5 },
      overflowSummary: '5 additional findings available',
    };

    // All suppression stages must be accounted for
    const totalSuppressed =
      diag.suppressionBreakdown.blocklist +
      diag.suppressionBreakdown.qualityFilter +
      diag.suppressionBreakdown.actionability_gate +
      diag.suppressionBreakdown.evidence_gate +
      diag.suppressionBreakdown.reflection +
      diag.suppressionBreakdown.dedup +
      diag.suppressionBreakdown.historical;

    expect(totalSuppressed).toBe(28);
    expect(diag.publicationBudget.selected + diag.publicationBudget.overflow).toBe(
      diag.publicationBudget.total,
    );
  });
});
