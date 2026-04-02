import type { ReviewResult } from '../review/review-engine.js';

export function renderLocalReviewResult(result: ReviewResult): string {
  const lines = [
    `OpenReview — ${result.outcome}`,
    '',
    result.summary,
    '',
  ];

  if (result.findings.length > 0) {
    lines.push('Findings:');
    for (const finding of result.findings) {
      lines.push(`- [${finding.severity.toUpperCase()}] ${finding.path}:${finding.line} ${finding.title}`);
      lines.push(`  ${finding.body}`);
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
  }

  return lines.join('\n').trimEnd();
}
