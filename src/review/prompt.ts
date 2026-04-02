import type { ReviewPrompt, ReviewRequest } from './contracts.js';

export const REVIEW_OUTPUT_CONTRACT = `Return exactly one JSON object with this shape:
{
  "outcome": "success" | "neutral",
  "summary": "string",
  "findings": [
    {
      "path": "string",
      "line": 123,
      "severity": "low" | "medium" | "high",
      "title": "string",
      "body": "string"
    }
  ]
}
Rules:
- Only report concrete bugs, correctness issues, security issues, regressions, or operational risks.
- Ignore style, formatting, naming, praise, and speculative nits.
- Every finding must be grounded in the supplied diff or pull request context.
- Use "success" when you found at least one actionable issue.
- Use "neutral" when no actionable issues are present, and return an empty findings array.
- Never return markdown fences, prose before/after the JSON, or the "failure" outcome.`;

export function buildReviewPrompt(request: ReviewRequest): ReviewPrompt {
  const fileSummary = request.files && request.files.length > 0
    ? request.files
        .map((file) => {
          const changeParts = [
            typeof file.additions === 'number' ? `+${file.additions}` : null,
            typeof file.deletions === 'number' ? `-${file.deletions}` : null,
          ].filter((value): value is string => value !== null);

          return changeParts.length > 0 ? `- ${file.path} (${changeParts.join(' / ')})` : `- ${file.path}`;
        })
        .join('\n')
    : '(not provided)';

  const reviewPolicySummary = request.reviewPolicy
    ? [
        request.reviewPolicy.instructions ? `Instructions: ${request.reviewPolicy.instructions}` : 'Instructions: (none)',
        request.reviewPolicy.paths?.include ? `Included paths: ${request.reviewPolicy.paths.include.join(', ')}` : 'Included paths: (all)',
        request.reviewPolicy.paths?.exclude ? `Excluded paths: ${request.reviewPolicy.paths.exclude.join(', ')}` : 'Excluded paths: (none)',
        request.reviewPolicy.limits?.maxFiles ? `Max files: ${request.reviewPolicy.limits.maxFiles}` : null,
        request.reviewPolicy.limits?.maxDiffLines ? `Max diff lines: ${request.reviewPolicy.limits.maxDiffLines}` : null,
      ].filter((line): line is string => line !== null).join('\n')
    : 'No repo-specific review policy was provided.';

  return {
    responseSchema: REVIEW_OUTPUT_CONTRACT,
    system: [
      'You are OpenReview, a senior code reviewer focused on high-signal bug and risk detection.',
      'Review the provided pull request context and only surface actionable issues that could break correctness, security, reliability, or maintainability.',
      'Follow any repo-specific instructions and path constraints when deciding what to review.',
      REVIEW_OUTPUT_CONTRACT,
    ].join('\n\n'),
    user: [
      `Repository: ${request.repository}`,
      `Pull Request: #${request.pullRequestNumber}`,
      `Head SHA: ${request.headSha}`,
      `Title: ${request.title}`,
      `Body: ${request.body.trim() === '' ? '(empty)' : request.body}`,
      'Repo Review Policy:',
      reviewPolicySummary,
      'Changed Files:',
      fileSummary,
      'Unified Diff:',
      request.diff,
    ].join('\n\n'),
  };
}
