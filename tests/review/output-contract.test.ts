import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  compileAnthropicToolInputSchema,
  compileGeminiResponseSchema,
  compileGeminiSchemaFromZod,
  compileJsonSchemaFromZod,
  compileOpenAIJsonSchema,
  compileOpenAIJsonSchemaFromZod,
  REVIEW_OUTPUT_CONTRACT,
  reviewModelOutcomes,
  reviewModelResultSchema,
  reviewResultSchema,
  reviewRuntimeResultSchema,
} from '../../src/review/output-contract.js';
import {
  parseModelReviewResult,
  parseReviewResult,
  ReviewSchemaError,
} from '../../src/review/schema.js';

describe('review output contract', () => {
  it('exports distinct model and runtime review-result schemas', () => {
    expect(reviewModelResultSchema.shape.summary).toBeDefined();
    expect(reviewModelResultSchema.shape.findings).toBeDefined();
    expect(reviewModelResultSchema.shape.outcome.options).toEqual(reviewModelOutcomes);
    expect('diagnostics' in reviewModelResultSchema.shape).toBe(false);
    expect(reviewRuntimeResultSchema.shape.outcome.options).toEqual([
      'success',
      'neutral',
      'failure',
    ]);
    expect(reviewRuntimeResultSchema.shape.diagnostics).toBeDefined();
    expect(reviewResultSchema).toBe(reviewRuntimeResultSchema);
  });

  it('renders a compact prompt contract string from the canonical schema', () => {
    expect(REVIEW_OUTPUT_CONTRACT).toContain('interface ReviewOutput');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('summary: string');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('findings: Array<{');
    expect(REVIEW_OUTPUT_CONTRACT).toContain("outcome: 'success' | 'neutral'");
    expect(REVIEW_OUTPUT_CONTRACT).not.toContain("'failure'");
    expect(REVIEW_OUTPUT_CONTRACT).toContain('owaspCategory?: string');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('cweId?: string');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('Never return markdown fences');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('Use "neutral" with an empty findings array');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('Severity definitions:');
    expect(REVIEW_OUTPUT_CONTRACT).toContain(
      'critical: Demonstrable exploit, data loss, or widespread outage with severe impact.',
    );
    expect(REVIEW_OUTPUT_CONTRACT).toContain('exact trigger, the observed failure');
    expect(REVIEW_OUTPUT_CONTRACT).toContain(
      'Every finding should include the confidence field when the model can determine it.',
    );
    expect(REVIEW_OUTPUT_CONTRACT).not.toContain(
      'Every finding MUST include the confidence field.',
    );
    expect(REVIEW_OUTPUT_CONTRACT).toContain('title should stay short');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('path must match the diff header verbatim');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('line refers to the new file');
    expect(REVIEW_OUTPUT_CONTRACT).toContain(
      'reproductionSteps are expected for high and critical findings',
    );
  });

  it('compiles an OpenAI JSON Schema payload from the canonical schema', () => {
    expect(compileOpenAIJsonSchema()).toEqual({
      name: 'review_result',
      strict: true,
      schema: expect.objectContaining({
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'findings', 'outcome'],
        properties: expect.objectContaining({
          summary: expect.objectContaining({ type: 'string', minLength: 1 }),
          findings: expect.objectContaining({ type: 'array' }),
          outcome: expect.objectContaining({ enum: ['success', 'neutral'] }),
        }),
      }),
    });

    expect(compileOpenAIJsonSchema().schema.properties?.findings).toEqual(
      expect.objectContaining({
        items: expect.objectContaining({
          properties: expect.objectContaining({
            path: expect.objectContaining({ type: 'string', minLength: 1 }),
            line: expect.objectContaining({ type: 'integer', minimum: 0 }),
            owaspCategory: expect.objectContaining({ type: 'string', minLength: 1 }),
            cweId: expect.objectContaining({ type: 'string', minLength: 1 }),
          }),
        }),
      }),
    );
  });

  it('compiles an Anthropic tool input schema from the canonical schema', () => {
    expect(compileAnthropicToolInputSchema()).toEqual(
      expect.objectContaining({
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'findings', 'outcome'],
        properties: expect.objectContaining({
          summary: expect.objectContaining({ type: 'string', minLength: 1 }),
          findings: expect.objectContaining({ type: 'array' }),
          outcome: expect.objectContaining({ enum: ['success', 'neutral'] }),
        }),
      }),
    );

    expect(compileAnthropicToolInputSchema().properties?.findings).toEqual(
      expect.objectContaining({
        items: expect.objectContaining({
          properties: expect.objectContaining({
            owaspCategory: expect.objectContaining({ type: 'string', minLength: 1 }),
            cweId: expect.objectContaining({ type: 'string', minLength: 1 }),
          }),
        }),
      }),
    );
  });

  it('compiles a Gemini response schema from the canonical schema', () => {
    expect(compileGeminiResponseSchema()).toEqual(
      expect.objectContaining({
        type: 'object',
        required: ['summary', 'findings', 'outcome'],
        properties: expect.objectContaining({
          summary: expect.objectContaining({ type: 'string', minLength: 1 }),
          findings: expect.objectContaining({ type: 'array' }),
          outcome: expect.objectContaining({ enum: ['success', 'neutral'] }),
        }),
      }),
    );

    expect(compileGeminiResponseSchema().properties?.findings).toEqual(
      expect.objectContaining({
        items: expect.objectContaining({
          properties: expect.objectContaining({
            path: expect.objectContaining({ type: 'string', minLength: 1 }),
            line: expect.objectContaining({ type: 'integer', minimum: 0 }),
            owaspCategory: expect.objectContaining({ type: 'string', minLength: 1 }),
            cweId: expect.objectContaining({ type: 'string', minLength: 1 }),
          }),
        }),
      }),
    );
  });

  it('compiles common zod wrappers without dropping constraints or throwing', () => {
    const wrappedSchema = z.object({
      summary: z.string().min(1).default('fallback summary'),
      line: z.number().int().nonnegative().nullable().readonly(),
    });

    expect(compileJsonSchemaFromZod(wrappedSchema)).toEqual(
      expect.objectContaining({
        type: 'object',
        properties: expect.objectContaining({
          summary: expect.objectContaining({ type: 'string', minLength: 1 }),
          line: expect.objectContaining({ type: ['integer', 'null'], minimum: 0 }),
        }),
      }),
    );

    expect(compileGeminiSchemaFromZod(wrappedSchema)).toEqual(
      expect.objectContaining({
        properties: expect.objectContaining({
          line: expect.objectContaining({ type: 'integer', minimum: 0, nullable: true }),
        }),
      }),
    );

    expect(compileGeminiResponseSchema().properties?.outcome).toEqual(
      expect.objectContaining({ enum: ['success', 'neutral'] }),
    );
  });

  it('strips model-authored diagnostics during review-result parsing', () => {
    const result = parseReviewResult({
      summary: 'Review completed',
      outcome: 'success',
      findings: [
        {
          path: 'src/example.ts',
          line: 1,
          severity: 'medium',
          title: 'Example finding',
          body: 'Example body',
        },
      ],
      diagnostics: {
        provider: 'fake-provider',
        model: 'fake-model',
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'fabricated',
      },
    });

    expect(result.diagnostics).toBeUndefined();
  });

  it('ignores malformed model-authored diagnostics before envelope validation', () => {
    const result = parseReviewResult({
      summary: 'Review completed',
      outcome: 'success',
      findings: [
        {
          path: 'src/example.ts',
          line: 1,
          severity: 'medium',
          title: 'Example finding',
          body: 'Example body',
        },
      ],
      diagnostics: 'not-an-object',
    });

    expect(result).toEqual({
      summary: 'Review completed',
      outcome: 'success',
      findings: [
        {
          path: 'src/example.ts',
          line: 1,
          severity: 'medium',
          title: 'Example finding',
          body: 'Example body',
        },
      ],
    });
  });

  it('strips model-authored diagnostics from failure payloads when no trusted diagnostics are supplied', () => {
    const result = parseReviewResult({
      summary: 'Provider output could not be completed.',
      outcome: 'failure',
      findings: [],
      diagnostics: {
        provider: 'fake-provider',
        model: 'fake-model',
        latencyMs: 999,
        usage: {
          promptTokens: 111,
          completionTokens: 222,
          totalTokens: 333,
        },
        warnings: ['fabricated warning'],
        errorCode: 'PROVIDER_REQUEST_FAILED',
        message: 'fabricated failure',
      },
    });

    expect(result.outcome).toBe('failure');
    expect(result.diagnostics).toBeUndefined();
  });

  it('rejects model-authored failure outcomes at the model parser boundary', () => {
    try {
      parseModelReviewResult({
        summary: 'Provider output could not be completed.',
        outcome: 'failure',
        findings: [],
        diagnostics: {
          errorCode: 'PROVIDER_REQUEST_FAILED',
          message: 'fabricated failure',
        },
      });
      throw new Error('Expected parseModelReviewResult to reject model-authored failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ReviewSchemaError);
      expect((error as ReviewSchemaError).issues).toEqual([
        {
          path: 'outcome',
          message: 'Model-authored failure outcome is not part of the canonical review contract',
        },
      ]);
    }
  });

  it('preserves trusted runtime diagnostics while still appending parse warnings', () => {
    const result = parseReviewResult(
      {
        summary: 'Review completed',
        outcome: 'success',
        findings: [
          {
            path: 'src/example.ts',
            line: 1,
            severity: 'medium',
            title: 'Valid finding',
            body: 'Valid body',
          },
          {
            path: '',
            line: 1,
            severity: 'medium',
            title: 'Invalid finding',
            body: 'Invalid body',
          },
        ],
      },
      {
        provider: 'openai',
        model: 'gpt-5.4',
        latencyMs: 123,
        usage: {
          promptTokens: 10,
          completionTokens: 5,
          totalTokens: 15,
        },
        warnings: ['provider warning'],
      },
    );

    expect(result.diagnostics).toEqual({
      provider: 'openai',
      model: 'gpt-5.4',
      latencyMs: 123,
      usage: {
        promptTokens: 10,
        completionTokens: 5,
        totalTokens: 15,
      },
      warnings: [
        'provider warning',
        'Dropped invalid finding at index 1: path: Finding path is required',
      ],
    });
  });

  it('normalizes neutral outcomes with findings to success', () => {
    const result = parseReviewResult({
      summary: 'Review completed',
      outcome: 'neutral',
      findings: [
        {
          path: 'src/example.ts',
          line: 3,
          severity: 'medium',
          title: 'Neutral outcome should not keep findings',
          body: 'Findings imply a successful issue-bearing review result.',
        },
      ],
    });

    expect(result.outcome).toBe('success');
    expect(result.findings).toHaveLength(1);
  });

  it('reuses canonical validated findings during review-result parsing', () => {
    const result = parseReviewResult({
      summary: 'Review completed',
      outcome: 'success',
      findings: [
        {
          path: 'src/example.ts',
          line: 1,
          severity: 'high',
          title: 'Security issue',
          body: 'Issue body',
          confidence: 'high',
          suggestion: 'Apply a guard',
          reproductionSteps: 'Trigger the vulnerable branch',
          owaspCategory: 'A01:2021-Broken Access Control',
          cweId: 'CWE-284',
        },
      ],
    });

    expect(result.findings).toEqual([
      {
        path: 'src/example.ts',
        line: 1,
        severity: 'high',
        title: 'Security issue',
        body: 'Issue body',
        confidence: 'high',
        suggestion: 'Apply a guard',
        reproductionSteps: 'Trigger the vulnerable branch',
        owaspCategory: 'A01:2021-Broken Access Control',
        cweId: 'CWE-284',
      },
    ]);
  });

  it('fails explicitly on unsupported zod nodes during schema compilation', () => {
    const unsupportedSchema = z.union([z.string(), z.number()]);

    expect(() => compileJsonSchemaFromZod(unsupportedSchema)).toThrow(
      /Unsupported review output schema node: ZodUnion/,
    );
    expect(() => compileGeminiSchemaFromZod(unsupportedSchema)).toThrow(
      /Unsupported review output schema node: ZodUnion/,
    );
    expect(() => compileOpenAIJsonSchemaFromZod(unsupportedSchema)).toThrow(
      /Unsupported review output schema node: ZodUnion/,
    );
  });

  it('fails loudly when required zod internals are unavailable', () => {
    const pipelineSchema = z.string().pipe(z.number());
    const pipelineDef = (pipelineSchema as unknown as { _def?: { out?: unknown } })._def;
    const originalOut = pipelineDef?.out;

    if (!pipelineDef || !('out' in pipelineDef)) {
      throw new Error('Test expects ZodPipeline internals to be present');
    }

    pipelineDef.out = undefined;

    try {
      expect(() => compileJsonSchemaFromZod(pipelineSchema)).toThrow(
        /Unsupported Zod internals for ZodPipeline: missing _def\.out/,
      );
    } finally {
      pipelineDef.out = originalOut;
    }
  });
});
