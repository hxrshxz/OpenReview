import type { Env } from '../config/env.js';
import type { ReviewMemoryContext } from '../review/contracts.js';
import type { ReviewFeedbackRecord, ReviewRunRecord, ReviewStateStore } from '../storage/sqlite.js';

export interface RuntimeConfigSummary {
  readonly service: 'openreview';
  readonly environment: Env['NODE_ENV'];
  readonly logLevel: Env['LOG_LEVEL'];
  readonly port: number;
  readonly storage: {
    readonly databasePath: string;
    readonly mode: 'memory' | 'file';
  };
  readonly github: {
    readonly appIdConfigured: boolean;
    readonly privateKeyConfigured: boolean;
    readonly webhookSecretConfigured: boolean;
  };
  readonly provider: {
    readonly selected: Env['OPENREVIEW_PROVIDER'];
    readonly mode: 'native' | 'compatible';
    readonly model: string;
    readonly apiKeyConfigured: boolean;
    readonly baseUrl?: string;
    readonly providerName?: string;
    readonly version?: string;
  };
}

export interface RuntimeReadinessSummary {
  readonly status: 'ready' | 'not_ready';
  readonly service: 'openreview';
  readonly environment: Env['NODE_ENV'];
  readonly provider: {
    readonly selected: Env['OPENREVIEW_PROVIDER'];
    readonly model: string;
  };
  readonly checks: {
    readonly config: 'ok' | 'failed';
    readonly storage: 'ok' | 'failed';
  };
  readonly issues?: readonly string[];
}

export interface AdminOverviewRunSummary {
  readonly id: string;
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly phase: string;
  readonly status: string;
  readonly outcome?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly errorCode?: string;
  readonly memorySelectionStatus?: string;
  readonly memorySelectedPaths?: readonly string[];
  readonly updatedAt: string;
}

export interface AdminOverviewSnapshot {
  readonly readiness: RuntimeReadinessSummary;
  readonly config: RuntimeConfigSummary;
  readonly recentRuns: readonly AdminOverviewRunSummary[];
  readonly recentFeedback: readonly ReviewFeedbackRecord[];
}

export function summarizeRuntimeConfig(env: Env): RuntimeConfigSummary {
  return {
    service: 'openreview',
    environment: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
    port: env.PORT,
    storage: {
      databasePath: env.DATABASE_PATH,
      mode: env.DATABASE_PATH === ':memory:' ? 'memory' : 'file',
    },
    github: {
      appIdConfigured: env.GITHUB_APP_ID.trim() !== '',
      privateKeyConfigured: env.GITHUB_APP_PRIVATE_KEY.trim() !== '',
      webhookSecretConfigured: env.GITHUB_WEBHOOK_SECRET.trim() !== '',
    },
    provider: getProviderSummary(env),
  };
}

export function getRuntimeReadiness(env: Env, store: ReviewStateStore): RuntimeReadinessSummary {
  const issues: string[] = [];
  let storageStatus: 'ok' | 'failed' = 'ok';

  try {
    void store.listReviewRuns();
  } catch (error) {
    storageStatus = 'failed';
    issues.push(error instanceof Error ? error.message : 'Storage inspection failed');
  }

  const status: RuntimeReadinessSummary['status'] = issues.length === 0 ? 'ready' : 'not_ready';

  return {
    status,
    service: 'openreview',
    environment: env.NODE_ENV,
    provider: {
      selected: env.OPENREVIEW_PROVIDER,
      model: getProviderSummary(env).model,
    },
    checks: {
      config: 'ok',
      storage: storageStatus,
    },
    ...(issues.length > 0 ? { issues } : {}),
  };
}

export function buildAdminOverviewSnapshot(env: Env, store: ReviewStateStore, limit = 8): AdminOverviewSnapshot {
  return {
    readiness: getRuntimeReadiness(env, store),
    config: summarizeRuntimeConfig(env),
    recentRuns: summarizeRecentRuns(store.listReviewRuns(), limit),
    recentFeedback: store.listRecentReviewFeedback(limit),
  };
}

export function summarizeRecentRuns(runs: readonly ReviewRunRecord[], limit = 8): readonly AdminOverviewRunSummary[] {
  return [...runs]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, limit)
    .map((run) => ({
      id: run.id,
      repository: run.repository,
      pullRequestNumber: run.pullRequestNumber,
      headSha: run.headSha,
      phase: run.phase,
      status: run.status,
      ...(run.reviewResult?.outcome ? { outcome: run.reviewResult.outcome } : {}),
      ...(run.reviewResult?.diagnostics?.provider ? { provider: run.reviewResult.diagnostics.provider } : {}),
      ...(run.reviewResult?.diagnostics?.model ? { model: run.reviewResult.diagnostics.model } : {}),
      ...(run.reviewResult?.diagnostics?.errorCode ? { errorCode: run.reviewResult.diagnostics.errorCode } : {}),
      ...summarizeMemorySelection(run.reviewRequest?.memoryContext),
      updatedAt: run.updatedAt,
    }));
}

function summarizeMemorySelection(memoryContext: ReviewMemoryContext | undefined): Partial<AdminOverviewRunSummary> {
  if (!memoryContext?.diagnostics?.selectionStatus) {
    return {};
  }

  return {
    memorySelectionStatus: memoryContext.diagnostics.selectionStatus,
    ...(memoryContext.diagnostics.selectedPaths ? { memorySelectedPaths: memoryContext.diagnostics.selectedPaths } : {}),
  };
}

function getProviderSummary(env: Env): RuntimeConfigSummary['provider'] {
  switch (env.OPENREVIEW_PROVIDER) {
    case 'openrouter':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'compatible',
        model: env.OPENROUTER_MODEL ?? 'openrouter/unspecified',
        apiKeyConfigured: (env.OPENROUTER_API_KEY ?? '').trim() !== '',
        baseUrl: env.OPENROUTER_BASE_URL,
      };
    case 'openai-compatible':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'compatible',
        model: env.OPENAI_COMPAT_MODEL ?? 'openai-compatible/unspecified',
        apiKeyConfigured: (env.OPENAI_COMPAT_API_KEY ?? '').trim() !== '',
        ...(env.OPENAI_COMPAT_BASE_URL ? { baseUrl: env.OPENAI_COMPAT_BASE_URL } : {}),
        providerName: env.OPENAI_COMPAT_PROVIDER_NAME,
      };
    case 'anthropic':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'native',
        model: env.ANTHROPIC_MODEL ?? 'anthropic/unspecified',
        apiKeyConfigured: (env.ANTHROPIC_API_KEY ?? '').trim() !== '',
        ...(env.ANTHROPIC_BASE_URL ? { baseUrl: env.ANTHROPIC_BASE_URL } : {}),
        version: env.ANTHROPIC_VERSION,
      };
    case 'gemini':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'native',
        model: env.GEMINI_MODEL ?? 'gemini/unspecified',
        apiKeyConfigured: (env.GEMINI_API_KEY ?? '').trim() !== '',
      };
    case 'openai':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'compatible',
        model: env.OPENAI_MODEL ?? 'openai/unspecified',
        apiKeyConfigured: (env.OPENAI_API_KEY ?? '').trim() !== '',
        baseUrl: 'https://api.openai.com/v1',
      };
    case 'ollama':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'compatible',
        model: env.OLLAMA_MODEL ?? 'ollama/unspecified',
        apiKeyConfigured: false,
        baseUrl: env.OLLAMA_BASE_URL,
      };
    case 'lm-studio':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'compatible',
        model: env.LM_STUDIO_MODEL ?? 'lm-studio/unspecified',
        apiKeyConfigured: false,
        baseUrl: env.LM_STUDIO_BASE_URL,
      };
    case 'llamacpp':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'compatible',
        model: env.LLAMACPP_MODEL ?? 'llamacpp/unspecified',
        apiKeyConfigured: false,
        baseUrl: env.LLAMACPP_BASE_URL,
      };
    case 'bedrock':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'native',
        model: env.BEDROCK_MODEL ?? 'bedrock/unspecified',
        apiKeyConfigured: (env.AWS_ACCESS_KEY_ID ?? '').trim() !== '',
      };
    case 'vertex':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'native',
        model: env.VERTEX_MODEL ?? 'vertex/unspecified',
        apiKeyConfigured: (env.VERTEX_PROJECT ?? '').trim() !== '',
      };
    case 'copilot':
      return {
        selected: env.OPENREVIEW_PROVIDER,
        mode: 'compatible',
        model: env.COPILOT_MODEL ?? 'gpt-4o',
        apiKeyConfigured: (env.GITHUB_TOKEN ?? '').trim() !== '',
        baseUrl: 'https://api.githubcopilot.com',
      };
    default:
      return assertNever(env.OPENREVIEW_PROVIDER);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unsupported review provider: ${String(value)}`);
}
