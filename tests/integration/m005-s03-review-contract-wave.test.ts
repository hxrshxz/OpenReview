import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { buildServerRuntime } from '../../src/http/server.js';
import {
  REVIEW_OUTPUT_CONTRACT,
  compileAnthropicToolInputSchema,
  compileGeminiResponseSchema,
  compileOpenAIJsonSchema,
} from '../../src/review/output-contract.js';
import type { ReviewModelResult } from '../../src/review/contracts.js';
import { createReviewEngine } from '../../src/review/review-engine.js';
import { makeTestEnv } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M005/S03 review contract wave', () => {
  it('propagates repo-config security mode into the shared review request and prompt while remaining compatible with providers that omit the new optional fields', async () => {
    const env = makeTestEnv({ DATABASE_PATH: ':memory:' });
    let seenRequest: any;
    let seenPrompt: any;
    const provider = {
      name: 'stub-provider',
      model: 'stub-model',
      review: vi.fn(
        async ({ request, prompt }: { request: any; prompt: any }): Promise<ReviewModelResult> => {
          seenRequest = request;
          seenPrompt = prompt;

          return {
            outcome: 'neutral',
            summary: 'No actionable security issues found in the changed lines.',
            findings: [],
          };
        },
      ),
    };

    const summaryClient = {
      createCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      updateCheckRun: vi.fn().mockResolvedValue({ id: 'check_1' }),
      listIssueComments: vi.fn().mockResolvedValue([]),
      createIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      updateIssueComment: vi.fn().mockResolvedValue({ id: 'comment_1' }),
      createReviewComment: vi.fn().mockResolvedValue({ id: 'inline_1' }),
      deleteReviewComment: vi.fn().mockResolvedValue(undefined),
    };

    const runtime = await buildServerRuntime({
      env,
      installationClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue({
          getPullRequest: vi.fn().mockResolvedValue({
            title: 'PR 42',
            body: 'security-mode fixture',
            headSha: 'abc123def456',
          }),
          listPullRequestFiles: vi
            .fn()
            .mockResolvedValue([
              { path: 'src/github/webhook-handler.ts', additions: 4, deletions: 1 },
            ]),
          getPullRequestDiff: vi
            .fn()
            .mockResolvedValue(
              [
                'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
                'index 1111111..2222222 100644',
                '--- a/src/github/webhook-handler.ts',
                '+++ b/src/github/webhook-handler.ts',
                '@@ -1 +1,2 @@',
                '-a',
                '+b',
                '+verify(rawBody)',
              ].join('\n'),
            ),
          getRepositoryContent: vi
            .fn()
            .mockResolvedValue(
              [
                'instructions: Focus on auth and webhook trust boundaries.',
                'security:',
                '  mode: security',
              ].join('\n'),
            ),
        }),
      },
      publisherClientFactory: {
        createInstallationClient: vi.fn().mockReturnValue(summaryClient),
      },
      reviewEngine: createReviewEngine(provider),
    });

    try {
      const body = JSON.stringify({
        action: 'opened',
        installation: { id: 7 },
        repository: { full_name: 'octo-org/openreview-fixtures' },
        pull_request: {
          number: 42,
          head: { sha: 'abc123def456' },
        },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': 'delivery-m005-s03-001',
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, body),
        },
        payload: body,
      });

      expect(response.statusCode).toBe(202);
      expect(provider.review).toHaveBeenCalledTimes(1);
      expect(seenRequest.reviewPolicy?.security?.mode).toBe('security');
      expect(seenPrompt.user).toContain('Security mode: security');
      expect(seenPrompt.responseSchema).toBe(REVIEW_OUTPUT_CONTRACT);
      expect(seenPrompt.user).toContain('- src/github/webhook-handler.ts (+4 / -1)');
      expect(seenPrompt.structuredOutput).toEqual({
        openai: compileOpenAIJsonSchema(),
        anthropic: compileAnthropicToolInputSchema(),
        gemini: compileGeminiResponseSchema(),
      });
      expect(summaryClient.createIssueComment).not.toHaveBeenCalled();
      expect(summaryClient.updateIssueComment).not.toHaveBeenCalled();
    } finally {
      await runtime.close();
    }
  });
});
