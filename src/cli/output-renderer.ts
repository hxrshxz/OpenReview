import type { ReviewResult, ReviewMemoryContext } from '../review/review-engine.js';
import { severityRank } from '../review/review-engine.js';
import type { PublicationBudgetPlan } from '../review/publication-budget.js';
import type { PipelineDiagnostics } from '../review/contracts.js';
import pc from 'picocolors';
import {
  severityBadge,
  outcomeLabel,
  styledBox,
  dim,
  bold,
  heading,
  location,
  SYM,
} from './ui/theme.js';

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
    filteredCount?: number;
    budgetPlan?: PublicationBudgetPlan;
    pipelineDiagnostics?: PipelineDiagnostics;
    verbose?: boolean;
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
  options: {
    memoryContext?: ReviewMemoryContext;
    filteredCount?: number;
    budgetPlan?: PublicationBudgetPlan;
    pipelineDiagnostics?: PipelineDiagnostics;
    verbose?: boolean;
  },
): string {
  const lines: string[] = [];

  // ── Header box ─────────────────────────────────
  const headerLines: string[] = [];
  headerLines.push(`Outcome: ${outcomeLabel(result.outcome)}`);
  if (result.prComplexity) {
    const c = result.prComplexity;
    headerLines.push(
      `Files: ${bold(String(c.fileCount))} | ${pc.green(`+${c.totalAdditions}`)} / ${pc.red(`-${c.totalDeletions}`)} | Concerns: ${bold(String(c.concernCount))}`,
    );
    headerLines.push(dim(c.verdict));
  }
  lines.push(styledBox(headerLines.join('\n'), 'OpenReview'));
  lines.push('');

  // ── Budget header ──────────────────────────────
  if (options.budgetPlan) {
    const plan = options.budgetPlan;
    const overflowCount = plan.overflow.length;
    if (overflowCount > 0) {
      lines.push(heading(`Published ${plan.selected.length} findings (${overflowCount} overflow)`));
    } else {
      lines.push(heading(`Published ${plan.selected.length} findings`));
    }
    lines.push('');
  }

  // ── Summary ────────────────────────────────────
  lines.push(result.summary);
  lines.push('');

  // ── Walkthrough ────────────────────────────────
  if (result.walkthroughSummary) {
    lines.push(heading('Walkthrough Summary:'));
    lines.push(result.walkthroughSummary);
    lines.push('');
  }

  // ── Risk summary ───────────────────────────────
  if (result.riskSummary) {
    lines.push(heading('Risk Summary:'));
    lines.push(result.riskSummary);
    lines.push('');
  }

  // ── Findings ───────────────────────────────────
  if (result.findings.length > 0) {
    const sorted = [...result.findings].sort(
      (a, b) => severityRank[a.severity] - severityRank[b.severity],
    );
    for (const finding of sorted) {
      const badge = severityBadge(finding.severity);
      const loc = location(finding.path, finding.line);
      lines.push(`${badge}  ${loc} ${dim('—')} ${bold(finding.title)}`);
      lines.push(`  ${finding.body}`);
      if (finding.reproductionSteps) {
        lines.push(`  ${dim('Repro:')} ${finding.reproductionSteps}`);
      }
      if (finding.owaspCategory) {
        lines.push(`  ${dim('OWASP:')} ${finding.owaspCategory}`);
      }
      if (finding.cweId) {
        lines.push(`  ${dim('CWE:')} ${finding.cweId}`);
      }
      lines.push('');
    }
  }

  if (options.filteredCount && options.filteredCount > 0) {
    lines.push(
      dim(
        `${SYM.bullet} ${options.filteredCount} low-confidence or noise findings were filtered. Use --severity nit to see all.`,
      ),
    );
    lines.push('');
  }

  // ── Overflow section ───────────────────────────
  if (options.budgetPlan && options.budgetPlan.overflow.length > 0) {
    lines.push(heading('Overflow'));
    lines.push(dim(options.budgetPlan.overflowSummary));
    lines.push('');
  }

  // ── Pipeline diagnostics (verbose) ─────────────
  if (options.verbose && options.pipelineDiagnostics) {
    const diag = options.pipelineDiagnostics;
    lines.push(dim('Pipeline Diagnostics:'));
    lines.push(
      dim(
        `  verifier: ${diag.verifierOutcomes.supported} supported, ${diag.verifierOutcomes.unsupported} unsupported, ${diag.verifierOutcomes.skipped} skipped, ${diag.verifierOutcomes.error} error`,
      ),
    );
    const sb = diag.suppressionBreakdown;
    lines.push(
      dim(
        `  suppression: blocklist=${sb.blocklist}, qualityFilter=${sb.qualityFilter}, actionability=${sb.actionability_gate}, evidence=${sb.evidence_gate}, reflection=${sb.reflection}, dedup=${sb.dedup}, historical=${sb.historical}`,
      ),
    );
    lines.push(
      dim(
        `  budget: total=${diag.publicationBudget.total}, selected=${diag.publicationBudget.selected}, overflow=${diag.publicationBudget.overflow}`,
      ),
    );
    if (diag.overflowSummary) {
      lines.push(dim(`  overflow: ${diag.overflowSummary}`));
    }
    lines.push('');
  }
  lines.push(styledBox(headerLines.join('\n'), 'OpenReview'));
  lines.push('');

  // ── Summary ────────────────────────────────────
  lines.push(result.summary);
  lines.push('');

  // ── Walkthrough ────────────────────────────────
  if (result.walkthroughSummary) {
    lines.push(heading('Walkthrough Summary:'));
    lines.push(result.walkthroughSummary);
    lines.push('');
  }

  // ── Risk summary ───────────────────────────────
  if (result.riskSummary) {
    lines.push(heading('Risk Summary:'));
    lines.push(result.riskSummary);
    lines.push('');
  }

  // ── Findings ───────────────────────────────────
  if (result.findings.length > 0) {
    const sorted = [...result.findings].sort(
      (a, b) => severityRank[a.severity] - severityRank[b.severity],
    );
    for (const finding of sorted) {
      const badge = severityBadge(finding.severity);
      const loc = location(finding.path, finding.line);
      lines.push(`${badge}  ${loc} ${dim('—')} ${bold(finding.title)}`);
      lines.push(`  ${finding.body}`);
      if (finding.reproductionSteps) {
        lines.push(`  ${dim('Repro:')} ${finding.reproductionSteps}`);
      }
      if (finding.owaspCategory) {
        lines.push(`  ${dim('OWASP:')} ${finding.owaspCategory}`);
      }
      if (finding.cweId) {
        lines.push(`  ${dim('CWE:')} ${finding.cweId}`);
      }
      lines.push('');
    }
  }

  if (options.filteredCount && options.filteredCount > 0) {
    lines.push(
      dim(
        `${SYM.bullet} ${options.filteredCount} low-confidence or noise findings were filtered. Use --severity nit to see all.`,
      ),
    );
    lines.push('');
  }

  // ── Memory diagnostics ─────────────────────────
  if (options.memoryContext) {
    lines.push(dim('Memory:'));
    if (options.memoryContext.diagnostics?.selectionStatus) {
      lines.push(dim(`  selection: ${options.memoryContext.diagnostics.selectionStatus}`));
    }
    if (typeof options.memoryContext.diagnostics?.selectedSourceCount === 'number') {
      lines.push(
        dim(`  selectedSources: ${options.memoryContext.diagnostics.selectedSourceCount}`),
      );
    }
    if (options.memoryContext.diagnostics?.reason) {
      lines.push(dim(`  reason: ${options.memoryContext.diagnostics.reason}`));
    }
    lines.push('');
  }

  // ── Diagnostics ────────────────────────────────
  if (result.diagnostics) {
    lines.push(dim('Diagnostics:'));
    if (result.diagnostics.errorCode) {
      lines.push(dim(`  errorCode: ${result.diagnostics.errorCode}`));
    }
    if (result.diagnostics.message) {
      lines.push(dim(`  message: ${result.diagnostics.message}`));
    }
    if (result.diagnostics.provider) {
      lines.push(dim(`  provider: ${result.diagnostics.provider}`));
    }
    if (result.diagnostics.model) {
      lines.push(dim(`  model: ${result.diagnostics.model}`));
    }
    if (result.diagnostics.warnings) {
      for (const warning of result.diagnostics.warnings) {
        lines.push(pc.yellow(`  ${SYM.triangle} warning: ${warning}`));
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
    const sorted = [...result.findings].sort(
      (a, b) => severityRank[a.severity] - severityRank[b.severity],
    );
    for (const finding of sorted) {
      lines.push(
        `- [${finding.severity.toUpperCase()}] ${finding.path}:${finding.line} - ${finding.title}`,
      );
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
