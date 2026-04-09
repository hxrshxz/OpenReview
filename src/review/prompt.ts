import type {
  PromptRenderingDiagnostics,
  ReviewPrompt,
  ReviewRequest,
} from './contracts.js';
import {
  REVIEW_OUTPUT_CONTRACT,
  compileAnthropicToolInputSchema,
  compileGeminiResponseSchema,
  compileOpenAIJsonSchema,
} from './output-contract.js';
import { computePromptBudget, type ComputePromptBudgetOptions } from './prompt-budget.js';

export { REVIEW_OUTPUT_CONTRACT } from './output-contract.js';

/**
 * Build a review prompt using layered assembly with deterministic budget buckets.
 *
 * Mandatory buckets (mission, rubric, diff) are always included.
 * Optional buckets (prompt_rules, codebase_context, impact_context, memory_context,
 * instructions) are included by priority until the token budget is exhausted.
 *
 * The returned ReviewPrompt shape is backward-compatible: { system, user, responseSchema, structuredOutput }.
 */
export function buildReviewPrompt(
  request: ReviewRequest,
  budgetOptions?: ComputePromptBudgetOptions,
): ReviewPrompt {
  const structuredOutput = {
    openai: compileOpenAIJsonSchema(),
    anthropic: compileAnthropicToolInputSchema(),
    gemini: compileGeminiResponseSchema(),
  };

  const plan = computePromptBudget(request, budgetOptions);

  // --- Build system prompt from mission + rubric + output contract ---
  const missionBucket = plan.buckets.find((b) => b.name === 'mission');
  const rubricBucket = plan.buckets.find((b) => b.name === 'rubric');

  const systemParts: string[] = [];
  if (missionBucket) {
    systemParts.push(missionBucket.content);
  }
  systemParts.push(REVIEW_OUTPUT_CONTRACT);
  if (rubricBucket) {
    systemParts.push(rubricBucket.content);
  }

  // --- Build user prompt from remaining buckets ---
  const diffBucket = plan.buckets.find((b) => b.name === 'diff');
  const userParts: string[] = [];

  // Optional context buckets (in declaration order from budget plan, excluding system-level buckets)
  const contextBucketNames = new Set([
    'prompt_rules',
    'codebase_context',
    'impact_context',
    'memory_context',
    'instructions',
  ]);
  for (const bucket of plan.buckets) {
    if (contextBucketNames.has(bucket.name)) {
      userParts.push(bucket.content);
    }
  }

  // Diff bucket (always present as mandatory)
  if (diffBucket) {
    userParts.push(diffBucket.content);
  }

  // Instruction sandwich closer
  userParts.push(
    'REMINDER: Your output must be valid JSON matching the ReviewOutput interface above. Every finding needs a concrete trigger scenario in the body. An empty findings array is valid. Do NOT generate style, naming, or documentation suggestions.',
  );

  // Build rendering diagnostics from the budget plan
  const renderingDiagnostics: PromptRenderingDiagnostics = {
    sectionsRendered: plan.buckets.map((b) => b.name),
    totalTokenEstimate: plan.usedTokens,
    truncatedSections: [...plan.truncated],
    omittedSections: [...plan.omitted],
  };

  return {
    responseSchema: REVIEW_OUTPUT_CONTRACT,
    structuredOutput,
    system: systemParts.join('\n\n'),
    user: userParts.join('\n\n'),
    renderingDiagnostics,
  };
}
