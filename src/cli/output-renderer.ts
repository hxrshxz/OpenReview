import type { ReviewResult, ReviewMemoryContext } from '../review/review-engine.js';
import { severityRank } from '../review/review-engine.js';

type ReviewRenderTarget = {
  mode: 'staged' | 'worktree' | 'committed' | 'all' | 'branch';
  baseRef?: string;
  cwd?: string;
};

type ReviewOutputFormat = 'text' | 'json' | 'agent';

export function renderLocalReviewResult(
  result: ReviewResult,
  options: {
    memoryContext?: ReviewMemoryContext;
    target?: ReviewRenderTarget;
    format?: ReviewOutputFormat;
  } = {},
): string {
  if (options.format === 'json') {
    return JSON.stringify({
      ...(options.target ? { target: options.target } : {}),
      result,
      memoryContext: options.memoryContext,
    });
  }

  if (options.format === 'agent') {
    return renderAgentReviewResult(result, options);
  }

  return renderTextReviewResult(result, options);
}

function renderTextReviewResult(
  result: ReviewResult,
  options: { memoryContext?: ReviewMemoryContext },
): string {
  const lines = [
    `OpenReview — ${result.outcome}`,
    '',
    result.summary,
    '',
  ];

  if (result.walkthroughSummary) {
    lines.push('Walkthrough Summary:');
    lines.push(result.walkthroughSummary);
    lines.push('');
  }

  if (result.riskSummary) {
    lines.push('Risk Summary:');
    lines.push(result.riskSummary);
    lines.push('');
  }

  if (result.prComplexity) {
    lines.push('PR Complexity:');
    lines.push(`  Files: ${result.prComplexity.fileCount} | +${result.prComplexity.totalAdditions} / -${result.prComplexity.totalDeletions} | Concerns: ${result.prComplexity.concernCount}`);
    lines.push(`  ${result.prComplexity.verdict}`);
    lines.push('');
  }

  if (result.findings.length > 0) {
    lines.push('Findings:');
    const sorted = [...result.findings].sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
    for (const finding of sorted) {
      lines.push(`- [${finding.severity.toUpperCase()}] ${finding.path}:${finding.line} — ${finding.title}`);
      lines.push(`  ${finding.body}`);
      if (finding.reproductionSteps) {
        lines.push(`  Repro: ${finding.reproductionSteps}`);
      }
      if (finding.owaspCategory) {
        lines.push(`  OWASP: ${finding.owaspCategory}`);
      }
      if (finding.cweId) {
        lines.push(`  CWE: ${finding.cweId}`);
      }
    }
    lines.push('');
  }

  if (options.memoryContext) {
    lines.push('Memory:');
    if (options.memoryContext.diagnostics?.selectionStatus) {
      lines.push(`- selection: ${options.memoryContext.diagnostics.selectionStatus}`);
    }
    if (typeof options.memoryContext.diagnostics?.selectedSourceCount === 'number') {
      lines.push(`- selectedSources: ${options.memoryContext.diagnostics.selectedSourceCount}`);
    }
    if (options.memoryContext.diagnostics?.reason) {
      lines.push(`- reason: ${options.memoryContext.diagnostics.reason}`);
    }
    lines.push('');
  }

  if (result.diagnostics) {
    lines.push('Diagnostics:');
    if (result.diagnostics.errorCode) {
      lines.push(`- errorCode: ${result.diagnostics.errorCode}`);
    }
    if (result.diagnostics.message) {
      lines.push(`- message: ${result.diagnostics.message}`);
    }
    if (result.diagnostics.provider) {
      lines.push(`- provider: ${result.diagnostics.provider}`);
    }
    if (result.diagnostics.model) {
      lines.push(`- model: ${result.diagnostics.model}`);
    }
    if (result.diagnostics.warnings) {
      for (const warning of result.diagnostics.warnings) {
        lines.push(`- warning: ${warning}`);
      }
    }
  }

  return lines.join('\n').trimEnd();
}

function renderAgentReviewResult(
  result: ReviewResult,
  options: { memoryContext?: ReviewMemoryContext; target?: ReviewRenderTarget },
): string {
  const lines = [
    'OpenReview Agent Report',
    `Target: ${formatAgentTarget(options.target)}`,
    `Outcome: ${result.outcome}`,
    'Summary:',
    result.summary,
    'Findings:',
  ];

  if (result.findings.length === 0) {
    lines.push('- none');
  } else {
    const sorted = [...result.findings].sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
    for (const finding of sorted) {
      lines.push(`- [${finding.severity.toUpperCase()}] ${finding.path}:${finding.line} - ${finding.title}`);
    }
  }

  if (options.memoryContext) {
    lines.push('Memory:');
    lines.push(`- repository: ${options.memoryContext.repository}`);
    lines.push(`- headSha: ${options.memoryContext.headSha}`);
    lines.push(`- summary: ${options.memoryContext.summary}`);
  }

  lines.push('Diagnostics:');
  appendDiagnosticLines(lines, result.diagnostics);

  return lines.join('\n');
}

function appendDiagnosticLines(lines: string[], diagnostics: ReviewResult['diagnostics']): void {
  if (!diagnostics) {
    lines.push('- none');
    return;
  }

  if (diagnostics.errorCode) {
    lines.push(`- errorCode: ${diagnostics.errorCode}`);
  }
  if (diagnostics.message) {
    lines.push(`- message: ${diagnostics.message}`);
  }
  if (diagnostics.provider) {
    lines.push(`- provider: ${diagnostics.provider}`);
  }
  if (diagnostics.model) {
    lines.push(`- model: ${diagnostics.model}`);
  }
  if (diagnostics.warnings) {
    for (const warning of diagnostics.warnings) {
      lines.push(`- warning: ${warning}`);
    }
  }
}

function formatAgentTarget(target?: ReviewRenderTarget): string {
  if (!target) {
    return 'staged';
  }

  if (target.baseRef) {
    return `${target.mode} (base=${target.baseRef})`;
  }

  return target.mode;
}
