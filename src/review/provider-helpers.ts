import type { ReviewDiagnostics, ReviewResult, ReviewUsage } from './contracts.js';

export function extractTextContent(content: unknown): string | null {
  if (typeof content === 'string' && content.trim() !== '') {
    return content;
  }

  if (!Array.isArray(content)) {
    return null;
  }

  const text = content
    .map((part) => {
      if (typeof part === 'string') {
        return part;
      }

      if (isRecord(part) && typeof part.text === 'string') {
        return part.text;
      }

      return '';
    })
    .join('')
    .trim();

  return text === '' ? null : text;
}

export function stripMarkdownFence(value: string): string {
  const trimmed = value.trim();

  // Primary: extract from first { or [ to last } or ] — most robust approach.
  // Handles fenced, unfenced, and JSON that contains ``` inside string values
  // (e.g. suggestion fields with code examples). The fence regex would stop at
  // the first internal ``` and produce truncated JSON; brace extraction doesn't.
  const start = trimmed.search(/[{\[]/);
  const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (start !== -1 && end !== -1 && end > start) {
    return trimmed.slice(start, end + 1);
  }

  // Fallback: greedy fence extraction for edge cases with no braces
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*)\s*```/i);
  if (fenceMatch?.[1]) {
    return fenceMatch[1].trim();
  }

  return trimmed;
}

export function toOpenAICompatibleUsage(
  usage:
    | {
        readonly prompt_tokens?: number;
        readonly completion_tokens?: number;
        readonly total_tokens?: number;
      }
    | undefined,
): ReviewUsage | undefined {
  if (!usage) {
    return undefined;
  }

  const mapped: ReviewUsage = {
    ...(typeof usage.prompt_tokens === 'number' ? { promptTokens: usage.prompt_tokens } : {}),
    ...(typeof usage.completion_tokens === 'number'
      ? { completionTokens: usage.completion_tokens }
      : {}),
    ...(typeof usage.total_tokens === 'number' ? { totalTokens: usage.total_tokens } : {}),
  };

  return Object.keys(mapped).length === 0 ? undefined : mapped;
}

export function toAnthropicUsage(
  usage:
    | {
        readonly input_tokens?: number;
        readonly output_tokens?: number;
      }
    | undefined,
): ReviewUsage | undefined {
  if (!usage) {
    return undefined;
  }

  const mapped: ReviewUsage = {
    ...(typeof usage.input_tokens === 'number' ? { promptTokens: usage.input_tokens } : {}),
    ...(typeof usage.output_tokens === 'number' ? { completionTokens: usage.output_tokens } : {}),
  };

  return Object.keys(mapped).length === 0 ? undefined : mapped;
}

export function withDiagnostics(
  result: ReviewResult,
  diagnostics: ReviewDiagnostics,
): ReviewResult {
  const mergedDiagnostics = mergeDiagnostics(result.diagnostics, diagnostics);

  return mergedDiagnostics ? { ...result, diagnostics: mergedDiagnostics } : result;
}

export function withProviderDefaults(
  diagnostics: ReviewDiagnostics,
  provider: string,
  model: string,
): ReviewDiagnostics {
  return mergeDiagnostics(diagnostics, { provider, model }) ?? { provider, model };
}

export function mergeDiagnostics(
  base: ReviewDiagnostics | undefined,
  extra: ReviewDiagnostics | undefined,
): ReviewDiagnostics | undefined {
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

export function classifyHttpError(status: number): string {
  if (status === 401 || status === 403) return 'PROVIDER_AUTH_FAILED';
  if (status === 429) return 'PROVIDER_RATE_LIMITED';
  if (status === 400) return 'PROVIDER_REQUEST_FAILED';
  if (status >= 500) return 'PROVIDER_REQUEST_FAILED';
  return 'PROVIDER_REQUEST_FAILED';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
