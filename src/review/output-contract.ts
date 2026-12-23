import { z } from 'zod';

import {
  type AnthropicToolInputSchema,
  type GeminiResponseSchema,
  type OpenAIJsonSchemaPayload,
  reviewErrorCodes,
  reviewOutcomes,
  reviewSeverities,
} from './contracts.js';

export const reviewModelOutcomes = ['success', 'neutral'] as const;

export const reviewFindingSchema = z.object({
  path: z.string().min(1, 'Finding path is required'),
  line: z.number().int().nonnegative('Finding line must be non-negative'),
  severity: z.enum(reviewSeverities),
  title: z.string().min(1, 'Finding title is required'),
  body: z.string().min(1, 'Finding body is required'),
  confidence: z.enum(['low', 'medium', 'high']).optional(),
  suggestion: z.string().min(1, 'Finding suggestion must not be empty').optional(),
  reproductionSteps: z.string().min(1, 'Finding reproduction steps must not be empty').optional(),
  owaspCategory: z.string().min(1, 'Finding OWASP category must not be empty').optional(),
  cweId: z.string().min(1, 'Finding CWE ID must not be empty').optional(),
});

export const reviewUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative().optional(),
  completionTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
});

export const reviewDiagnosticsSchema = z.object({
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  latencyMs: z.number().nonnegative().optional(),
  usage: reviewUsageSchema.optional(),
  warnings: z.array(z.string().min(1)).optional(),
  errorCode: z.enum(reviewErrorCodes).optional(),
  message: z.string().min(1).optional(),
});

export const prComplexitySchema = z.object({
  fileCount: z.number().int().nonnegative(),
  totalAdditions: z.number().int().nonnegative(),
  totalDeletions: z.number().int().nonnegative(),
  concernCount: z.number().int().nonnegative(),
  verdict: z.string().min(1, 'PR complexity verdict is required'),
});

export const reviewModelResultSchema = z.object({
  summary: z.string().min(1, 'Summary is required'),
  walkthroughSummary: z.string().min(1, 'Walkthrough summary must not be empty').optional(),
  riskSummary: z.string().min(1, 'Risk summary must not be empty').optional(),
  prComplexity: prComplexitySchema.optional(),
  findings: z.array(reviewFindingSchema),
  outcome: z.enum(reviewModelOutcomes),
});

export const reviewRuntimeResultSchema = reviewModelResultSchema.extend({
  outcome: z.enum(reviewOutcomes),
  diagnostics: reviewDiagnosticsSchema.optional(),
});

export const reviewResultSchema = reviewRuntimeResultSchema;

type JsonSchema = {
  readonly type?: string | readonly string[];
  readonly enum?: readonly string[];
  readonly nullable?: boolean;
  readonly minLength?: number;
  readonly minimum?: number;
  readonly items?: JsonSchema;
  readonly properties?: Record<string, JsonSchema>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
};

type ZodNodeTypeName = { readonly _def?: { readonly typeName?: string } };

function getZodTypeName(schema: z.ZodTypeAny): string {
  const typeName = (schema as ZodNodeTypeName)._def?.typeName;

  if (typeof typeName !== 'string' || typeName.length === 0) {
    throw new Error('Unsupported Zod internals: missing _def.typeName');
  }

  return typeName;
}

function requireZodNumberChecks(schema: z.ZodNumber): readonly z.ZodNumberCheck[] {
  const checks = (schema as { _def?: { checks?: readonly z.ZodNumberCheck[] } })._def?.checks;

  if (!Array.isArray(checks)) {
    throw new Error('Unsupported Zod internals for ZodNumber: missing _def.checks');
  }

  return checks;
}

function requireZodStringChecks(schema: z.ZodString): readonly z.ZodStringCheck[] {
  const checks = (schema as { _def?: { checks?: readonly z.ZodStringCheck[] } })._def?.checks;

  if (!Array.isArray(checks)) {
    throw new Error('Unsupported Zod internals for ZodString: missing _def.checks');
  }

  return checks;
}

function requireZodPipelineOutput(schema: z.ZodPipeline<any, any>): z.ZodTypeAny {
  const output = (schema as { _def?: { out?: z.ZodTypeAny } })._def?.out;

  if (!(output instanceof z.ZodType)) {
    throw new Error('Unsupported Zod internals for ZodPipeline: missing _def.out');
  }

  return output;
}

function unwrapSchema(schema: z.ZodTypeAny): {
  schema: z.ZodTypeAny;
  optional: boolean;
  nullable: boolean;
} {
  let current = schema;
  let optional = false;
  let nullable = false;

  while (true) {
    if (current instanceof z.ZodOptional) {
      optional = true;
      current = current.unwrap();
      continue;
    }

    if (current instanceof z.ZodNullable) {
      nullable = true;
      current = current.unwrap();
      continue;
    }

    if (current instanceof z.ZodDefault) {
      optional = true;
      current = current.removeDefault();
      continue;
    }

    if (current instanceof z.ZodCatch) {
      current = current.removeCatch();
      continue;
    }

    if (current instanceof z.ZodReadonly) {
      current = current.unwrap();
      continue;
    }

    if (current instanceof z.ZodBranded) {
      current = current.unwrap();
      continue;
    }

    if (current instanceof z.ZodEffects) {
      current = current.innerType();
      continue;
    }

    if (current instanceof z.ZodPipeline) {
      current = requireZodPipelineOutput(current);
      continue;
    }

    return { schema: current, optional, nullable };
  }
}

function applyStringConstraints(schema: z.ZodString, compiled: JsonSchema): JsonSchema {
  const checks = requireZodStringChecks(schema);
  const minLength = checks.find((check) => check.kind === 'min')?.value;

  return {
    ...compiled,
    ...(typeof minLength === 'number' ? { minLength } : {}),
  };
}

function withJsonSchemaNullability(compiled: JsonSchema, nullable: boolean): JsonSchema {
  if (!nullable) {
    return compiled;
  }

  if (!compiled.type) {
    return compiled;
  }

  const types = Array.isArray(compiled.type) ? [...compiled.type] : [compiled.type];
  return {
    ...compiled,
    type: types.includes('null') ? types : [...types, 'null'],
  };
}

function applyNumberConstraints(schema: z.ZodNumber, compiled: JsonSchema): JsonSchema {
  const checks = requireZodNumberChecks(schema);
  const isInteger = checks.some((check) => check.kind === 'int');
  const minimum = checks.find(
    (check): check is Extract<(typeof checks)[number], { kind: 'min'; value: number }> =>
      check.kind === 'min' && check.inclusive !== false,
  )?.value;

  return {
    ...compiled,
    type: isInteger ? 'integer' : 'number',
    ...(typeof minimum === 'number' ? { minimum } : {}),
  };
}

function compileJsonSchema(schema: z.ZodTypeAny): JsonSchema {
  const unwrapped = unwrapSchema(schema);

  if (unwrapped.schema instanceof z.ZodString) {
    return withJsonSchemaNullability(
      applyStringConstraints(unwrapped.schema, { type: 'string' }),
      unwrapped.nullable,
    );
  }

  if (unwrapped.schema instanceof z.ZodNumber) {
    return withJsonSchemaNullability(
      applyNumberConstraints(unwrapped.schema, { type: 'number' }),
      unwrapped.nullable,
    );
  }

  if (unwrapped.schema instanceof z.ZodArray) {
    return withJsonSchemaNullability(
      {
        type: 'array',
        items: compileJsonSchema(unwrapped.schema.element),
      },
      unwrapped.nullable,
    );
  }

  if (unwrapped.schema instanceof z.ZodEnum) {
    return withJsonSchemaNullability(
      {
        type: 'string',
        enum: [...unwrapped.schema.options],
      },
      unwrapped.nullable,
    );
  }

  if (unwrapped.schema instanceof z.ZodObject) {
    const shape: Record<string, z.ZodTypeAny> = unwrapped.schema.shape;
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];

    for (const [key, value] of Object.entries(shape)) {
      const field = unwrapSchema(value);
      properties[key] = compileJsonSchema(value);
      if (!field.optional) {
        required.push(key);
      }
    }

    return withJsonSchemaNullability(
      {
        type: 'object',
        properties,
        required,
        additionalProperties: false,
      },
      unwrapped.nullable,
    );
  }

  throw new Error(`Unsupported review output schema node: ${getZodTypeName(unwrapped.schema)}`);
}

function renderTypeLiteral(schema: z.ZodTypeAny, depth: number): string {
  const unwrapped = unwrapSchema(schema);
  const indent = '  '.repeat(depth);
  const childIndent = '  '.repeat(depth + 1);

  if (unwrapped.schema instanceof z.ZodString) {
    return unwrapped.nullable ? 'string | null' : 'string';
  }

  if (unwrapped.schema instanceof z.ZodNumber) {
    return unwrapped.nullable ? 'number | null' : 'number';
  }

  if (unwrapped.schema instanceof z.ZodEnum) {
    const rendered = unwrapped.schema.options.map((option: string) => `'${option}'`).join(' | ');
    return unwrapped.nullable ? `${rendered} | null` : rendered;
  }

  if (unwrapped.schema instanceof z.ZodArray) {
    const element = unwrapped.schema.element;
    const rendered =
      element instanceof z.ZodObject
        ? `Array<${renderTypeLiteral(element, depth)}>`
        : `${renderTypeLiteral(element, depth)}[]`;

    return unwrapped.nullable ? `${rendered} | null` : rendered;
  }

  if (unwrapped.schema instanceof z.ZodObject) {
    const lines = ['{'];
    const shape: Record<string, z.ZodTypeAny> = unwrapped.schema.shape;

    for (const [key, rawValue] of Object.entries(shape)) {
      const field = unwrapSchema(rawValue);
      lines.push(
        `${childIndent}${key}${field.optional ? '?' : ''}: ${renderTypeLiteral(rawValue, depth + 1)};`,
      );
    }

    lines.push(`${indent}}`);
    const rendered = lines.join('\n');
    return unwrapped.nullable ? `${rendered} | null` : rendered;
  }

  throw new Error(`Unsupported review output contract node: ${getZodTypeName(unwrapped.schema)}`);
}

function toGeminiSchema(schema: JsonSchema): GeminiResponseSchema {
  const compiled: {
    type?: GeminiResponseSchema['type'];
    enum?: GeminiResponseSchema['enum'];
    nullable?: GeminiResponseSchema['nullable'];
    minLength?: GeminiResponseSchema['minLength'];
    minimum?: GeminiResponseSchema['minimum'];
    items?: GeminiResponseSchema['items'];
    properties?: GeminiResponseSchema['properties'];
    required?: GeminiResponseSchema['required'];
    propertyOrdering?: GeminiResponseSchema['propertyOrdering'];
  } = {};

  if (schema.type) {
    const primaryType = Array.isArray(schema.type)
      ? schema.type.find((value) => value !== 'null')
      : schema.type;
    const isNullable = Array.isArray(schema.type) && schema.type.includes('null');

    if (primaryType) {
      compiled.type = primaryType as GeminiResponseSchema['type'];
    }

    if (isNullable) {
      compiled.nullable = true;
    }
  }

  if (schema.enum) {
    compiled.enum = [...schema.enum];
  }

  if (schema.items) {
    compiled.items = toGeminiSchema(schema.items);
  }

  if (schema.properties) {
    compiled.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([key, value]) => [key, toGeminiSchema(value)]),
    );
    compiled.propertyOrdering = Object.keys(schema.properties);
  }

  if (schema.required) {
    compiled.required = [...schema.required];
  }

  if (typeof schema.minLength === 'number') {
    compiled.minLength = schema.minLength;
  }

  if (typeof schema.minimum === 'number') {
    compiled.minimum = schema.minimum;
  }

  if (schema.nullable) {
    compiled.nullable = true;
  }

  return compiled as GeminiResponseSchema;
}

export const REVIEW_OUTPUT_CONTRACT = [
  'The output must be valid JSON matching this TypeScript interface:',
  '',
  `interface ReviewOutput ${renderTypeLiteral(reviewModelResultSchema, 0)}`,
  '',
  'Severity definitions:',
  '- critical: Demonstrable exploit, data loss, or widespread outage with severe impact.',
  '- high: Clear user-facing failure, security exposure, duplicate side effect, or broken core workflow.',
  '- medium: Real correctness or reliability failure under a specific plausible condition.',
  '- low: Minor issue with limited impact.',
  '- nit: Genuinely useful style observation (use sparingly).',
  '',
  'Rules:',
  '- Use "success" when at least one finding is reported.',
  '- Use "neutral" with an empty findings array when no issues are found.',
  '- Every finding should include the confidence field when the model can determine it.',
  '- Finding title should stay short and scannable.',
  '- Finding path must match the diff header verbatim.',
  '- Finding line refers to the new file line number.',
  '- Each finding body must explain the exact trigger, the observed failure, and why this changed code causes it. Avoid generic warnings.',
  '- Give a concrete, safe fix in suggestion when possible. Use plain language unless you can provide an exact single-line replacement.',
  '- Do not raise severity to make a finding sound important; rank by impact and likelihood.',
  '- reproductionSteps are expected for high and critical findings.',
  '- Never return markdown fences, prose outside JSON, or "failure" as outcome.',
  '',
  'Security finding fields:',
  '- Use owaspCategory for OWASP labels such as A03:2021-Injection.',
  '- Use cweId for CWE identifiers such as CWE-79.',
].join('\n');

export function compileOpenAIJsonSchema(): OpenAIJsonSchemaPayload {
  return compileOpenAIJsonSchemaFromZod(reviewModelResultSchema);
}

export function compileOpenAIJsonSchemaFromZod(schema: z.ZodTypeAny): OpenAIJsonSchemaPayload {
  return {
    name: 'review_result',
    strict: true,
    schema: compileJsonSchemaFromZod(schema),
  };
}

export function compileAnthropicToolInputSchema(): AnthropicToolInputSchema {
  return compileJsonSchemaFromZod(reviewModelResultSchema);
}

export function compileGeminiResponseSchema(): GeminiResponseSchema {
  return compileGeminiSchemaFromZod(reviewModelResultSchema);
}

export function compileJsonSchemaFromZod(schema: z.ZodTypeAny): AnthropicToolInputSchema {
  return compileJsonSchema(schema) as AnthropicToolInputSchema;
}

export function compileGeminiSchemaFromZod(schema: z.ZodTypeAny): GeminiResponseSchema {
  return toGeminiSchema(compileJsonSchema(schema));
}
