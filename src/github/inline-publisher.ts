import { mapFindingToDiff } from './diff-mapper.js';
import { severityRank } from '../review/review-engine.js';
import type { ReviewRequest, ReviewResult } from '../review/review-engine.js';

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
}

export interface InlineFindingPublisher {
  publish(input: InlineFindingPublicationInput): Promise<{
    status: 'published' | 'partial';
    inlineComments: Array<{ commentId: string; path: string; line: number }>;
    unmappedFindings: Array<{ path: string; line: number; title: string }>;
    diagnostics?: {
      errorCode: 'INLINE_FINDING_UNMAPPED';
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

      const sorted = [...input.reviewResult.findings].sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
      const budgeted = input.maxComments ? sorted.slice(0, input.maxComments) : sorted;

      for (const finding of budgeted) {
        const mapped = mapFindingToDiff(input.reviewRequest, finding);

        if (!mapped) {
          unmappedFindings.push({
            path: finding.path,
            line: finding.line,
            title: finding.title,
          });
          continue;
        }

        const comment = await options.client.createReviewComment({
          repository: input.repository,
          pullRequestNumber: input.pullRequestNumber,
          headSha: input.headSha,
          path: mapped.path,
          line: mapped.line,
          side: mapped.side,
          body: renderInlineFindingBody(finding),
        });

        inlineComments.push({
          commentId: comment.id,
          path: mapped.path,
          line: mapped.line,
        });
      }

      if (unmappedFindings.length > 0) {
        return {
          status: 'partial',
          inlineComments,
          unmappedFindings,
          diagnostics: {
            errorCode: 'INLINE_FINDING_UNMAPPED',
            message: 'One or more findings could not be mapped to the current pull request diff.',
          },
        };
      }

      return {
        status: 'published',
        inlineComments,
        unmappedFindings,
      };
    },
  };
}

function renderInlineFindingBody(finding: ReviewResult['findings'][number]): string {
  const lines = [`**${finding.severity.toUpperCase()}** ${finding.title}`, '', finding.body];

  if (finding.owaspCategory || finding.cweId) {
    const cweTag = finding.cweId ? ` (${finding.cweId})` : '';
    lines.push('', `🔒 **Security:** ${finding.owaspCategory ?? ''}${cweTag}`.trim());
  }

  if (finding.confidence === 'high' && finding.suggestion) {
    lines.push('', '```suggestion', finding.suggestion, '```');
  }

  if (finding.reproductionSteps) {
    lines.push('', '**Reproduction Steps:**', finding.reproductionSteps);
  }

  return lines.join('\n');
}
