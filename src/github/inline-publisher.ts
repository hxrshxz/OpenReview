import type { PublicationBudgetPlan } from '../review/publication-budget.js';
import type { ReviewRequest, ReviewResult } from '../review/review-engine.js';
import { severityRank } from '../review/review-engine.js';
import { mapFindingToDiff } from './diff-mapper.js';
import { priorityLabel } from './formatting.js';

export interface GitHubInlinePublisherClient {
  createReviewComment(input: {
    repository: string;
    pullRequestNumber: number;
    headSha: string;
    path: string;
    line: number;
    side: 'RIGHT';
    body: string;
  }): Promise<{ id: string }>;
}

export interface InlineFindingPublicationInput {
  readonly repository: string;
  readonly pullRequestNumber: number;
  readonly headSha: string;
  readonly reviewRequest: ReviewRequest;
  readonly reviewResult: ReviewResult;
  readonly maxComments?: number;
  /** When provided, only `budgetPlan.selected` findings are published. */
  readonly budgetPlan?: PublicationBudgetPlan;
}

export interface InlineFindingPublisher {
  publish(input: InlineFindingPublicationInput): Promise<{
    status: 'published' | 'partial';
    inlineComments: Array<{ commentId: string; path: string; line: number }>;
    unmappedFindings: Array<{ path: string; line: number; title: string }>;
    failedComments: Array<{ path: string; line: number; title: string; error: string }>;
    diagnostics?: {
      errorCode: 'INLINE_FINDING_UNMAPPED' | 'INLINE_COMMENT_FAILED';
      message: string;
    };
  }>;
}

export function createInlineFindingPublisher(options: {
  client: GitHubInlinePublisherClient;
}): InlineFindingPublisher {
  return {
    async publish(input) {
      const inlineComments: Array<{ commentId: string; path: string; line: number }> = [];
      const unmappedFindings: Array<{ path: string; line: number; title: string }> = [];
      const failedComments: Array<{ path: string; line: number; title: string; error: string }> =
        [];

      // When a budget plan is present, publish only the selected findings.
      // Otherwise fall back to the full findings list (backward compat).
      const findingsSource = input.budgetPlan
        ? input.budgetPlan.selected
        : input.reviewResult.findings;

      const sorted = [...findingsSource].sort(
        (a, b) => severityRank[a.severity] - severityRank[b.severity],
      );
      const budgeted = input.maxComments ? sorted.slice(0, input.maxComments) : sorted;

      // Map findings to diff positions, collecting unmapped ones upfront
      const mappedFindings: Array<{
        finding: (typeof budgeted)[number];
        diffPosition: NonNullable<ReturnType<typeof mapFindingToDiff>>;
      }> = [];

      for (const finding of budgeted) {
        const mapped = mapFindingToDiff(input.reviewRequest, finding);
        if (!mapped) {
          unmappedFindings.push({
            path: finding.path,
            line: finding.line,
            title: finding.title,
          });
        } else {
          mappedFindings.push({ finding, diffPosition: mapped });
        }
      }

      // Process inline comments in batches of 5 for performance
      const BATCH_SIZE = 5;

      for (let i = 0; i < mappedFindings.length; i += BATCH_SIZE) {
        const batch = mappedFindings.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.allSettled(
          batch.map(async ({ finding, diffPosition }) => {
            const comment = await options.client.createReviewComment({
              repository: input.repository,
              pullRequestNumber: input.pullRequestNumber,
              headSha: input.headSha,
              path: diffPosition.path,
              line: diffPosition.line,
              side: diffPosition.side,
              body: renderInlineFindingBody(finding),
            });
            return {
              finding,
              commentId: comment.id,
              path: diffPosition.path,
              line: diffPosition.line,
            };
          }),
        );

        for (const [j, result] of batchResults.entries()) {
          if (result.status === 'fulfilled') {
            inlineComments.push({
              commentId: result.value.commentId,
              path: result.value.path,
              line: result.value.line,
            });
          } else {
            const entry = batch[j]!;
            failedComments.push({
              path: entry.diffPosition.path,
              line: entry.diffPosition.line,
              title: entry.finding.title,
              error: result.reason instanceof Error ? result.reason.message : String(result.reason),
            });
          }
        }
      }

      const hasDegradation = unmappedFindings.length > 0 || failedComments.length > 0;

      if (hasDegradation) {
        const messages: string[] = [];
        if (unmappedFindings.length > 0) {
          messages.push(
            `${unmappedFindings.length} finding(s) could not be mapped to the current pull request diff`,
          );
        }
        if (failedComments.length > 0) {
          messages.push(`${failedComments.length} inline comment(s) failed to publish`);
        }

        return {
          status: 'partial',
          inlineComments,
          unmappedFindings,
          failedComments,
          diagnostics: {
            errorCode:
              failedComments.length > 0 ? 'INLINE_COMMENT_FAILED' : 'INLINE_FINDING_UNMAPPED',
            message: messages.join('. ') + '.',
          },
        };
      }

      return {
        status: 'published',
        inlineComments,
        unmappedFindings,
        failedComments,
      };
    },
  };
}

function categoryBadge(finding: { owaspCategory?: string; cweId?: string }): string {
  if (finding.owaspCategory || finding.cweId) {
    return ' ![security](https://img.shields.io/badge/-Security-6f42c1?style=flat-square)';
  }
  return '';
}

function renderInlineFindingBody(finding: ReviewResult['findings'][number]): string {
  const category = categoryBadge(finding).trim();
  const lines = [
    `### ${priorityLabel(finding.severity)} · ${finding.title.replace(/\*/g, '\\*')}`,
    '',
    ...(category ? [category, ''] : []),
    finding.body,
  ];

  if (finding.owaspCategory || finding.cweId) {
    const parts = [finding.owaspCategory, finding.cweId].filter(Boolean).map((p) => `\`${p}\``);
    lines.push('', parts.join(' · '));
  }

  if (finding.suggestion && finding.confidence === 'high' && isCodeSuggestion(finding.suggestion)) {
    const longestRun = (finding.suggestion.match(/`+/g) ?? []).reduce(
      (max, run) => Math.max(max, run.length),
      0,
    );
    const fence = '`'.repeat(Math.max(3, longestRun + 1));
    lines.push('', '**Suggested change**', '', `${fence}suggestion`, finding.suggestion, fence);
  } else if (finding.suggestion) {
    lines.push('', `**Suggested fix:** ${finding.suggestion}`);
  }

  if (finding.reproductionSteps) {
    lines.push('', `**Trigger:** ${finding.reproductionSteps}`);
  }

  return lines.join('\n');
}

function isCodeSuggestion(suggestion: string): boolean {
  const trimmed = suggestion.trim();
  if (trimmed !== suggestion || trimmed.includes('\n') || trimmed.length > 300) return false;
  return (
    /^(?:const|let|var|return|throw|await|if\s*\(|[\w$.]+\s*(?:\(|=))/.test(trimmed) &&
    /[;{}]$/.test(trimmed)
  );
}
