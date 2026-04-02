import { describe, expect, it } from 'vitest';

import { renderLocalReviewResult } from '../../src/cli/output-renderer.js';

describe('local output renderer contracts', () => {
  it('renders status, summary, findings, and diagnostics for terminal output', () => {
    expect(
      renderLocalReviewResult({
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
      }),
    ).toContain('Signature validation can be bypassed');
  });
});
