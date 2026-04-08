import type {
  RepoIndexNode,
  ReviewGotchaContext,
  ReviewPrompt,
  ReviewRequest,
} from './contracts.js';
import { extractPathsFromDiff } from './path-normalizer.js';

const MAX_PROMPT_CHARS = 500_000; // ~125k tokens, safe for most models

export const REVIEW_OUTPUT_CONTRACT = `The output must be valid JSON matching this TypeScript interface:

interface ReviewOutput {
  outcome: 'success' | 'neutral';
  summary: string;                   // 2-3 sentence high-level summary
  walkthroughSummary?: string;       // Brief walkthrough of changes
  riskSummary?: string;              // Key risks identified
  prComplexity?: {
    fileCount: number;
    totalAdditions: number;
    totalDeletions: number;
    concernCount: number;            // Distinct directories or functional areas touched
    verdict: string;                 // One sentence: well-scoped or should be split
  };
  findings: Array<{
    path: string;                    // Full file path from diff header, verbatim
    line: number;                    // Line number in the new file
    severity: 'critical' | 'high' | 'medium' | 'low' | 'nit';
    confidence: 'high' | 'medium' | 'low';
    title: string;                   // One-line issue title (max 80 chars)
    body: string;                    // What is wrong, why it matters, concrete trigger scenario
    suggestion?: string;             // Concrete code fix if applicable
    reproductionSteps?: string;      // Required for critical/high severity
    owaspCategory?: string;          // e.g. "A01:2021-Broken Access Control" (security only)
    cweId?: string;                  // e.g. "CWE-79" (security only)
  }>;
}

Severity definitions:
- critical: Will crash, corrupt data, or create a security vulnerability if shipped.
- high: Likely bug or regression that will affect users.
- medium: Correctness concern under specific conditions.
- low: Minor issue with limited impact.
- nit: Genuinely useful style observation (use sparingly).

Rules:
- Use "success" when at least one finding is reported.
- Use "neutral" with an empty findings array when no issues are found.
- Every finding MUST include the confidence field.
- Never return markdown fences, prose outside JSON, or "failure" as outcome.`;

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

  // --- System prompt: instruction sandwich ---
  // 1. Role + goal (strong opener)
  // 2. Schema (from REVIEW_OUTPUT_CONTRACT)
  // 3. Negative constraints
  // 4. Domain-guided reasoning
  const systemParts = [
    // 1. Role + goal
    'You are OpenReview, a senior code reviewer focused on high-signal bug and risk detection.',
    'Review the provided pull request context and only surface actionable issues that could break correctness, security, reliability, or maintainability.',
    'Follow any repo-specific instructions, bounded repo memory, and path constraints when deciding what to review.',

    // 2. Schema
    REVIEW_OUTPUT_CONTRACT,

    // 3. Negative constraints
    `## Constraints
Do NOT flag style preferences, formatting, or naming conventions unless they introduce a defect.
Do NOT suggest adding comments, docstrings, or type annotations.
Do NOT speculate about code outside the diff unless you can identify the specific affected code path.
An empty findings array is acceptable and preferred over uncertain findings.
Prefer not reporting over guessing.
If a diff entry shows a binary file (e.g., images, compiled assets, fonts), skip it — do not generate findings for binary files.`,

    // 4. Domain-guided reasoning
    `## Reasoning guidelines
For each potential issue, trace the data flow to verify the problem is real.
Only report issues where you can describe a concrete trigger scenario.
Calibrate confidence carefully: use "high" only for findings directly supported by the changed code, "medium" when making reasonable inferences from context, and "low" when speculating.
Before reporting a finding, ask yourself: "Would a senior engineer reviewing this PR agree this needs to be addressed before merge?" If the answer is no, do not report it.`,

    // Security mode (conditional)
    ...(securityModeGuidance ? [securityModeGuidance] : []),
  ];

  // --- User prompt: instruction sandwich ---
  // 1. PR metadata
  // 2. Repo review policy
  // 3. Feedback / memory / gotcha context
  // 4. Changed files list
  // 5. Diff (in middle, surrounded by context)
  // 6. Restatement of key rules (instruction sandwich closer)
  const userParts = [
    // 1. PR metadata
    `Repository: ${request.repository}`,
    `Pull Request: #${request.pullRequestNumber}`,
    `Head SHA: ${request.headSha}`,
    `Title: ${request.title}`,
    `Body: ${request.body.trim() === '' ? '(empty)' : request.body}`,

    // 2. Repo review policy
    'Repo Review Policy:',
    reviewPolicySummary,

    // 3. Feedback / memory / gotcha context
    'Explicit Feedback Context:',
    feedbackSummary,
    memorySection,
    ...(gotchaSection ? [gotchaSection] : []),
    ...(codebaseContextSection ? [codebaseContextSection] : []),

    // 4. Changed files list
    'Changed Files:',
    fileSummary,
    diffPathsSection,

    // 5. Diff
    ...(truncationNotice ? [truncationNotice] : []),
    'Unified Diff:',
    request.diff,

    // 6. Instruction sandwich closer
    'REMINDER: Your output must be valid JSON matching the ReviewOutput interface above. Every finding needs a concrete trigger scenario in the body. An empty findings array is valid. Do NOT generate style, naming, or documentation suggestions.',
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
