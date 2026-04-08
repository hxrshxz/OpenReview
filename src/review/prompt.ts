import type {
  RepoIndexNode,
  ReviewGotchaContext,
  ReviewPrompt,
  ReviewRequest,
} from './contracts.js';
import { extractPathsFromDiff } from './path-normalizer.js';

const MAX_PROMPT_CHARS = 500_000; // ~125k tokens, safe for most models

export const REVIEW_OUTPUT_CONTRACT = `Return exactly one JSON object with this shape:
{
  "outcome": "success" | "neutral",
  "summary": "string",
  "walkthroughSummary": "string (optional)",
  "riskSummary": "string (optional)",
  "prComplexity": { "fileCount": N, "totalAdditions": N, "totalDeletions": N, "concernCount": N, "verdict": "string" } (optional),
  "findings": [
    {
      "path": "string",
      "line": 123,
      "severity": "critical" | "high" | "medium" | "low" | "nit",
      "title": "string",
      "body": "string",
      "confidence": "low" | "medium" | "high" (optional),
      "suggestion": "string" (optional),
      "reproductionSteps": "string" (optional),
      "owaspCategory": "string" (optional),
      "cweId": "string" (optional)
    }
  ]
}
Severity tiers:
- critical: Will crash, corrupt data, or create a security vulnerability if shipped.
- high: Likely bug or regression that will affect users.
- medium: Correctness concern that could cause issues under certain conditions.
- low: Minor issue with limited impact.
- nit: Style or readability observation (only include when the finding is genuinely useful).
When a finding relates to a security vulnerability, include:
- owaspCategory: the relevant OWASP Top 10 2021 category (e.g., "A01:2021-Broken Access Control", "A03:2021-Injection")
- cweId: the specific CWE identifier (e.g., "CWE-79", "CWE-89", "CWE-502")
Only include these for genuine security concerns, not code quality or style issues.
Rules:
- Only report concrete bugs, correctness issues, security issues, regressions, or operational risks. Correctness issues include: calling a function or method that does not exist or has been renamed, wrong argument order or types, missing await on async calls, null/undefined dereferences, and off-by-one errors.
- Ignore style, formatting, naming, praise, and speculative nits.
- Every finding must be grounded in the supplied diff or pull request context.
- Only include suggestion when you can express a concrete replacement for the changed line(s).
- Only use high confidence for findings that are directly supported by the changed code and context.
- Include reproductionSteps for findings of severity critical or high — describe a concrete scenario that triggers the issue.
- Always include prComplexity with file count, additions, deletions, concern count (number of distinct directories or functional areas touched), and a one-sentence verdict on whether the PR should be split or is well-scoped.
- Use "success" when you found at least one actionable issue.
- Use "neutral" when no actionable issues are present, and return an empty findings array.
- Never return markdown fences, prose before/after the JSON, or the "failure" outcome.`;

function renderIndexNodes(nodes: readonly RepoIndexNode[], depth: number = 0): string {
  const indent = '  '.repeat(depth);
  return nodes
    .map((node) => {
      const summary = node.summary ? ` — ${node.summary}` : '';
      const line = `${indent}- [${node.type}] ${node.path}${summary}`;
      if (node.children && node.children.length > 0) {
        return `${line}\n${renderIndexNodes(node.children, depth + 1)}`;
      }
      return line;
    })
    .join('\n');
}

const MAX_GOTCHA_TOKEN_BUDGET = 3000;

function renderGotchaSection(context: ReviewGotchaContext): string | null {
  if (context.entries.length === 0) {
    return null;
  }

  const lines: string[] = [
    '## Repository Learnings (MANDATORY)',
    'The following patterns have been learned from previous reviews of this repository.',
    'You MUST respect these learnings:',
    '',
  ];

  let estimatedTokens = 50; // Header overhead

  for (const entry of context.entries) {
    const filePart = entry.filePattern ? ` (file: ${entry.filePattern})` : '';
    const descPart = entry.description ? ` — ${entry.description}` : '';
    const line = `- [${entry.directive}] ${entry.category}: "${entry.title}"${descPart}${filePart}`;
    const lineTokenEstimate = Math.ceil(line.length / 4);

    if (estimatedTokens + lineTokenEstimate > MAX_GOTCHA_TOKEN_BUDGET) {
      lines.push('- ... (additional learnings truncated for token budget)');
      break;
    }

    lines.push(line);
    estimatedTokens += lineTokenEstimate;
  }

  return lines.join('\n');
}

export function buildReviewPrompt(request: ReviewRequest): ReviewPrompt {
  const fileSummary =
    request.files && request.files.length > 0
      ? request.files
          .map((file) => {
            const changeParts = [
              typeof file.additions === 'number' ? `+${file.additions}` : null,
              typeof file.deletions === 'number' ? `-${file.deletions}` : null,
            ].filter((value): value is string => value !== null);

            return changeParts.length > 0
              ? `- ${file.path} (${changeParts.join(' / ')})`
              : `- ${file.path}`;
          })
          .join('\n')
      : '(not provided)';

  const reviewPolicySummary = request.reviewPolicy
    ? [
        request.reviewPolicy.instructions
          ? `Instructions: ${request.reviewPolicy.instructions}`
          : 'Instructions: (none)',
        request.reviewPolicy.security?.mode
          ? `Security mode: ${request.reviewPolicy.security.mode}`
          : 'Security mode: standard',
        request.reviewPolicy.paths?.include
          ? `Included paths: ${request.reviewPolicy.paths.include.join(', ')}`
          : 'Included paths: (all)',
        request.reviewPolicy.paths?.exclude
          ? `Excluded paths: ${request.reviewPolicy.paths.exclude.join(', ')}`
          : 'Excluded paths: (none)',
        request.reviewPolicy.limits?.maxFiles
          ? `Max files: ${request.reviewPolicy.limits.maxFiles}`
          : null,
        request.reviewPolicy.limits?.maxDiffLines
          ? `Max diff lines: ${request.reviewPolicy.limits.maxDiffLines}`
          : null,
      ]
        .filter((line): line is string => line !== null)
        .join('\n')
    : 'No repo-specific review policy was provided.';

  const feedbackSummary = request.feedbackContext
    ? [
        request.feedbackContext.summary,
        ...request.feedbackContext.entries.map((entry) => {
          const target =
            entry.findingPath && typeof entry.findingLine === 'number'
              ? ` on ${entry.findingPath}:${entry.findingLine}`
              : '';
          return `- ${entry.category}${target}: ${entry.reason}`;
        }),
      ].join('\n')
    : 'No explicit feedback context was provided.';

  const memorySummary = request.memoryContext
    ? [
        request.memoryContext.summary,
        request.memoryContext.diagnostics?.selectionStatus
          ? `Selection: ${request.memoryContext.diagnostics.selectionStatus}${request.memoryContext.diagnostics.reason ? ` — ${request.memoryContext.diagnostics.reason}` : ''}`
          : null,
        ...(request.memoryContext.selectedSources &&
        request.memoryContext.selectedSources.length > 0
          ? request.memoryContext.selectedSources
          : request.memoryContext.sources
        ).map((source) => `- ${source.title} (${source.path}): ${source.excerpt}`),
      ]
        .filter((line): line is string => line !== null)
        .join('\n')
    : 'No repo memory context was provided.';

  const codebaseContextSection =
    request.codebaseContext && request.codebaseContext.relevantNodes.length > 0
      ? [
          '## Codebase Context',
          '',
          `Index status: ${request.codebaseContext.indexStatus}`,
          'Relevant repository structure and summaries:',
          '',
          renderIndexNodes(request.codebaseContext.relevantNodes),
        ].join('\n')
      : null;

  const diffPaths = [...extractPathsFromDiff(request.diff)];
  const diffPathsSection =
    diffPaths.length > 0
      ? `Changed file paths (use EXACTLY these strings in finding.path, verbatim):\n${diffPaths.join('\n')}`
      : 'Changed file paths: (none parsed from diff)';

  const securityModeGuidance =
    request.reviewPolicy?.security?.mode === 'security'
      ? `## Security Review Mode

You are in security review mode. Pay special attention to:
- OWASP Top 10 2021 categories
- Common CWE patterns
- Secret/credential exposure
- Injection vulnerabilities (SQL, XSS, command)
- Authentication and authorization flaws
- Insecure deserialization
- Broken access control

For every security-related finding, you MUST include owaspCategory and cweId.`
      : null;

  const truncationNotice = request.diffTruncated
    ? 'NOTE: This diff has been truncated to fit context limits. You are reviewing a partial diff — some files or hunks may be missing.'
    : null;

  const gotchaSection = request.gotchaContext ? renderGotchaSection(request.gotchaContext) : null;

  const memorySection = ['Repo Memory:', memorySummary].join('\n');

  const systemParts = [
    'You are OpenReview, a senior code reviewer focused on high-signal bug and risk detection.',
    'Review the provided pull request context and only surface actionable issues that could break correctness, security, reliability, or maintainability.',
    'Follow any repo-specific instructions, bounded repo memory, and path constraints when deciding what to review.',
    "Calibrate severity carefully. Most style and naming issues should NOT be reported. Use 'nit' only for genuinely useful observations.",
    'If a diff entry shows a binary file (e.g., images, compiled assets, fonts), skip it — do not generate findings for binary files.',
    // Quality gate: explicitly permit empty results and require self-assessment
    'If the diff has no issues worth reporting, return an empty findings array with outcome "neutral". No findings is a valid and desirable outcome — do NOT invent issues to fill the response.',
    'Before reporting a finding, ask yourself: "Would a senior engineer reviewing this PR agree this needs to be addressed before merge?" If the answer is no, do not report it.',
    'Calibrate confidence carefully: use "high" only for findings directly supported by the changed code, "medium" when making reasonable inferences from context, and "low" when speculating. Every finding MUST include the confidence field.',
    'When reviewing for correctness, explicitly check: wrong or renamed function/method calls, incorrect argument order or types, missing await on async functions, null/undefined/index-out-of-bounds dereferences, and off-by-one errors in loops or slices.',
    ...(securityModeGuidance ? [securityModeGuidance] : []),
    REVIEW_OUTPUT_CONTRACT,
  ];

  const userParts = [
    `Repository: ${request.repository}`,
    `Pull Request: #${request.pullRequestNumber}`,
    `Head SHA: ${request.headSha}`,
    `Title: ${request.title}`,
    `Body: ${request.body.trim() === '' ? '(empty)' : request.body}`,
    'Repo Review Policy:',
    reviewPolicySummary,
    'Explicit Feedback Context:',
    feedbackSummary,
    memorySection,
    ...(gotchaSection ? [gotchaSection] : []),
    ...(codebaseContextSection ? [codebaseContextSection] : []),
    'Changed Files:',
    fileSummary,
    diffPathsSection,
    ...(truncationNotice ? [truncationNotice] : []),
    'Unified Diff:',
    request.diff,
  ];

  // Holistic prompt budget — truncate lower-priority sections if total is too large
  let totalChars = systemParts.join('\n').length + userParts.join('\n').length;

  if (totalChars > MAX_PROMPT_CHARS) {
    // Priority order: diff (essential) > gotchas > memory > codebase context
    // Remove codebase context first, then memory, then truncate gotchas
    const codebaseIdx = userParts.findIndex((p) => p.includes('Codebase Context'));
    if (codebaseIdx !== -1 && totalChars > MAX_PROMPT_CHARS) {
      totalChars -= userParts[codebaseIdx]!.length;
      userParts.splice(codebaseIdx, 1);
    }

    const memoryIdx = userParts.findIndex((p) => p.startsWith('Repo Memory:'));
    if (memoryIdx !== -1 && totalChars > MAX_PROMPT_CHARS) {
      totalChars -= userParts[memoryIdx]!.length;
      userParts.splice(memoryIdx, 1);
    }
  }

  return {
    responseSchema: REVIEW_OUTPUT_CONTRACT,
    system: systemParts.join('\n\n'),
    user: userParts.join('\n\n'),
  };
}
