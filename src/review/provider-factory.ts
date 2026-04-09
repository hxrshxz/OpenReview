import type { Env } from '../config/env.js';
import type { ReviewProvider } from './contracts.js';
import type { Logger } from '../observability/logger.js';
import { assertNever } from '../shared/type-utils.js';
import { createAnthropicProvider } from './anthropic-provider.js';
import { createBedrockProvider } from './bedrock-provider.js';
import { createCopilotProvider } from './copilot-provider.js';
import { createGeminiProvider } from './gemini-provider.js';
import { createOpenAICompatibleProvider } from './openai-compatible-provider.js';
import { createOpenRouterProvider } from './openrouter-provider.js';
import { createVertexProvider } from './vertex-provider.js';

export interface CreateReviewProviderOptions {
  readonly env: Env;
  readonly fetch?: typeof fetch;
  readonly logger?: Logger;
}

const STRUCTURED_OUTPUT_PROVIDER_NAMES = new Set(['openai']);
const STRUCTURED_OUTPUT_BASE_URL_PATTERNS = [/^https:\/\/api\.openai\.com(?:\/|$)/i];

function supportsOpenAICompatibleStructuredOutputs(env: {
  readonly OPENAI_COMPAT_PROVIDER_NAME?: string | undefined;
  readonly OPENAI_COMPAT_BASE_URL?: string | undefined;
}): boolean {
  const providerName = env.OPENAI_COMPAT_PROVIDER_NAME?.trim().toLowerCase();
  if (providerName && STRUCTURED_OUTPUT_PROVIDER_NAMES.has(providerName)) {
    return true;
  }

  const baseUrl = env.OPENAI_COMPAT_BASE_URL?.trim();
  if (!baseUrl) {
    return false;
  }

  return STRUCTURED_OUTPUT_BASE_URL_PATTERNS.some((pattern) => pattern.test(baseUrl));
}

export function createReviewProviderFromEnv({
  env,
  fetch,
  logger,
}: CreateReviewProviderOptions): ReviewProvider {
  switch (env.OPENREVIEW_PROVIDER) {
    case 'openrouter':
      return createOpenRouterProvider({ env, ...(fetch ? { fetch } : {}) });
    case 'openai-compatible':
      return createOpenAICompatibleProvider({
        env,
        supportsStructuredOutputs: supportsOpenAICompatibleStructuredOutputs(env),
        ...(fetch ? { fetch } : {}),
      });
    case 'anthropic':
      return createAnthropicProvider({ env, ...(fetch ? { fetch } : {}) });
    case 'gemini':
      logger?.warn('provider.gemini.api_key_in_url', {
        detail:
          'Gemini provider sends the API key as a URL query parameter per Google API conventions. Ensure network logs are not exposed.',
      });
      return createGeminiProvider({ env, ...(fetch ? { fetch } : {}) });
    case 'openai':
      return createOpenAICompatibleProvider({
        env: {
          OPENAI_COMPAT_API_KEY: env.OPENAI_API_KEY,
          OPENAI_COMPAT_MODEL: env.OPENAI_MODEL,
          OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
          OPENAI_COMPAT_PROVIDER_NAME: 'openai',
        },
        supportsStructuredOutputs: true,
        ...(fetch ? { fetch } : {}),
      });
    case 'ollama':
      return createOpenAICompatibleProvider({
        env: {
          OPENAI_COMPAT_API_KEY: 'local',
          OPENAI_COMPAT_MODEL: env.OLLAMA_MODEL,
          OPENAI_COMPAT_BASE_URL: env.OLLAMA_BASE_URL,
          OPENAI_COMPAT_PROVIDER_NAME: 'ollama',
        },
        supportsStructuredOutputs: false,
        ...(fetch ? { fetch } : {}),
      });
    case 'lm-studio':
      return createOpenAICompatibleProvider({
        env: {
          OPENAI_COMPAT_API_KEY: 'local',
          OPENAI_COMPAT_MODEL: env.LM_STUDIO_MODEL,
          OPENAI_COMPAT_BASE_URL: env.LM_STUDIO_BASE_URL,
          OPENAI_COMPAT_PROVIDER_NAME: 'lm-studio',
        },
        supportsStructuredOutputs: false,
        ...(fetch ? { fetch } : {}),
      });
    case 'llamacpp':
      return createOpenAICompatibleProvider({
        env: {
          OPENAI_COMPAT_API_KEY: 'local',
          OPENAI_COMPAT_MODEL: env.LLAMACPP_MODEL,
          OPENAI_COMPAT_BASE_URL: env.LLAMACPP_BASE_URL,
          OPENAI_COMPAT_PROVIDER_NAME: 'llamacpp',
        },
        supportsStructuredOutputs: false,
        ...(fetch ? { fetch } : {}),
      });
    case 'bedrock':
      return createBedrockProvider({ env });
    case 'vertex':
      return createVertexProvider({ env, ...(fetch ? { fetch } : {}) });
    case 'copilot':
      return createCopilotProvider({ env, ...(fetch ? { fetch } : {}) });
    default:
      return assertNever(env.OPENREVIEW_PROVIDER);
  }
}
