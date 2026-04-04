import { describe, expect, it } from 'vitest';

import { renderLocalReviewResult } from '../../src/cli/output-renderer.js';

describe('local output renderer contracts', () => {
  it('renders status, summary, findings, memory diagnostics, and provider diagnostics for terminal output', () => {
    expect(
      renderLocalReviewResult(
        {
          outcome: 'neutral',
          summary: 'OpenReview completed with degraded provider output.',
          findings: [
            {
              path: 'src/github/webhook-handler.ts',
              line: 25,
              severity: 'high',
              title: 'Signature validation can be bypassed',
              body: 'The raw body must be part of the signature verification input.',
            },
          ],
          diagnostics: {
            errorCode: 'PROVIDER_RESPONSE_INVALID',
            message: 'Provider returned malformed review output',
          },
        },
        {
          memoryContext: {
            repository: 'openreview-fixture-repo',
            headSha: 'abc123def456',
            generatedAt: '2026-04-03T00:00:00.000Z',
            summary: 'Repo memory synthesized from README.md.',
            sources: [
              {
                path: 'README.md',
                title: 'Project README',
                excerpt: 'Fixture repo context',
              },
            ],
            selectedSources: [],
            diagnostics: {
              candidateCount: 5,
              sourceCount: 1,
              selectionStatus: 'miss',
              selectedSourceCount: 0,
              reason: 'No bounded repo-memory source matched the current diff or changed files.',
              activeHeadSha: 'abc123def456',
            },
          },
        },
      ),
    ).toContain('selection: miss');
  });
});
