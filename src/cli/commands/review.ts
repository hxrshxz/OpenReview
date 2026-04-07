import { spinner } from '@clack/prompts';

import { loadCliEnv, type CliEnv } from '../../config/env.js';
import { type Env } from '../../config/env.js';
import { severityRank } from '../../review/contracts.js';
import { applyQualityFilter } from '../../review/quality-filter.js';
import { createReviewProviderFromEnv } from '../../review/provider-factory.js';
import { createReviewEngine, type ReviewEngine } from '../../review/review-engine.js';
import {
  parseOpenReviewCliArgs,
  type ReviewCommandOptions,
  validateReviewCommandOptions,
} from '../command.js';
import { buildLocalReviewRequest } from '../local-review-request.js';
import { renderLocalReviewResult } from '../output-renderer.js';

export interface CliCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ReviewRunOptions {
  readonly quiet?: boolean;
  readonly verbose?: boolean;
}

export async function runReviewCommand(
  options: ReviewCommandOptions,
  runtime: { reviewEngine?: ReviewEngine; env?: Env } = {},
  runOptions: ReviewRunOptions = {},
): Promise<CliCommandResult> {
  validateReviewCommandOptions(options);

  const parsed = parseOpenReviewCliArgs(options);
  const startTime = Date.now();

  // Only load CLI env when we need to create a provider (no pre-built engine)
  let reviewEngine: ReviewEngine;
  let cliEnv: CliEnv | undefined;

  if (runtime.reviewEngine) {
    reviewEngine = runtime.reviewEngine;
  } else {
    cliEnv = (runtime.env as CliEnv | undefined) ?? loadCliEnv();
    reviewEngine = createReviewEngine(createReviewProviderFromEnv({ env: cliEnv as Env }));
  }

  const request = await buildLocalReviewRequest({
    target: parsed.target,
    ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
  });

  // ── Verbose diagnostics (stderr, before review) ──────────────
  if (runOptions.verbose) {
    const diffLineCount = request.diff.split('\n').length;
    const charCount = request.diff.length;
    const tokenEstimate = Math.round(charCount / 4);

    if (cliEnv) {
      process.stderr.write(`[verbose] Provider: ${cliEnv.OPENREVIEW_PROVIDER}\n`);
      const modelName = resolveModelName(cliEnv);
      if (modelName) {
        process.stderr.write(`[verbose] Model: ${modelName}\n`);
      }
    }

    process.stderr.write(`[verbose] Files: ${request.files?.length ?? 0}\n`);
    process.stderr.write(`[verbose] Diff lines: ${diffLineCount}\n`);
    process.stderr.write(`[verbose] Token estimate: ~${tokenEstimate}\n`);
  }

  const quiet = runOptions.quiet === true;
  const isJson = parsed.format === 'json';
  const useSpinner =
    !quiet && (!parsed.format || parsed.format === 'text') && process.stdout.isTTY === true;
  const s = useSpinner ? spinner() : undefined;

  // ── Signal handling (Ctrl+C) ─────────────────────────────────
  const onSignal = () => {
    s?.stop('Review cancelled.');
    process.stderr.write('Review cancelled.\n');
    process.exit(130);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  s?.start('Analyzing changes...');

  let result;
  try {
    result = await reviewEngine.review(request);
    const n = result.findings.length;
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

    if (!quiet && !isJson) {
      s?.stop(`Found ${n} ${n === 1 ? 'finding' : 'findings'} in ${elapsed}s`);
    } else {
      s?.stop();
    }
  } catch (error) {
    s?.stop('Review failed');
    throw error;
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }

  // Apply quality filtering
  const filterResult = applyQualityFilter(result.findings, {
    ...(parsed.severity ? { minSeverity: parsed.severity } : {}),
  });

  // Severity-based exit code: exit 1 only when --fail-on is explicitly set
  // Default: exit 1 only on review failure (provider error), exit 0 otherwise
  const failOn = parsed.failOn;
  const hasBlockingFindings =
    failOn != null &&
    result.outcome !== 'failure' &&
    filterResult.findings.some((f) => severityRank[f.severity] <= severityRank[failOn]);
  const exitCode = result.outcome === 'failure' ? 1 : hasBlockingFindings ? 1 : 0;

  return {
    exitCode,
    stdout: renderLocalReviewResult(
      { ...result, findings: filterResult.findings },
      {
        ...(request.memoryContext ? { memoryContext: request.memoryContext } : {}),
        target: {
          mode: parsed.target.mode,
          ...(parsed.target.baseRef ? { baseRef: parsed.target.baseRef } : {}),
          ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
        },
        ...(parsed.format ? { format: parsed.format } : {}),
        ...(filterResult.filtered > 0 ? { filteredCount: filterResult.filtered } : {}),
      },
    ),
    stderr: '',
  };
}

function resolveModelName(env: CliEnv): string | undefined {
  switch (env.OPENREVIEW_PROVIDER) {
    case 'openrouter':
      return env.OPENROUTER_MODEL;
    case 'openai-compatible':
      return env.OPENAI_COMPAT_MODEL;
    case 'anthropic':
      return env.ANTHROPIC_MODEL;
    case 'gemini':
      return env.GEMINI_MODEL;
    case 'openai':
      return env.OPENAI_MODEL;
    case 'ollama':
      return env.OLLAMA_MODEL;
    case 'lm-studio':
      return env.LM_STUDIO_MODEL;
    case 'llamacpp':
      return env.LLAMACPP_MODEL;
    case 'bedrock':
      return env.BEDROCK_MODEL;
    case 'vertex':
      return env.VERTEX_MODEL;
    case 'copilot':
      return env.COPILOT_MODEL;
    default:
      return undefined;
  }
}
