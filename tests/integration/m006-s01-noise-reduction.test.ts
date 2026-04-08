import { describe, expect, it, vi } from 'vitest';
import stripAnsi from 'strip-ansi';

import {
  reviewFindingSchema,
  reviewResultSchema,
  reviewRequestSchema,
  parseReviewResult,
} from '../../src/review/schema.js';
import { createConsensusReviewEngine } from '../../src/review/consensus-engine.js';
import type { ReviewEngine, ReviewResult, ReviewFinding } from '../../src/review/review-engine.js';
import { severityRank } from '../../src/review/review-engine.js';
import { createInlineFindingPublisher } from '../../src/github/inline-publisher.js';
import { renderLocalReviewResult } from '../../src/cli/output-renderer.js';
import { REVIEW_OUTPUT_CONTRACT } from '../../src/review/prompt.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockEngine(results: ReviewResult[]): ReviewEngine {
  let callIndex = 0;
  return {
    async review(): Promise<ReviewResult> {
      const result = results[callIndex % results.length]!;
      callIndex++;
      return result;
    },
  };
}

function createFailingEngine(results: (ReviewResult | Error)[]): ReviewEngine {
  let callIndex = 0;
  return {
    async review(): Promise<ReviewResult> {
      const item = results[callIndex % results.length]!;
      callIndex++;
      if (item instanceof Error) {
        throw item;
      }
      return item;
    },
  };
}

function createMockInlineClient() {
  let commentIndex = 0;
  return {
    createReviewComment: vi.fn(
      async (_input: {
        repository: string;
        pullRequestNumber: number;
        headSha: string;
        path: string;
        line: number;
        side: 'RIGHT';
        body: string;
      }) => ({ id: `comment-${++commentIndex}` }),
    ),
  };
}

function makeFinding(
  overrides: Partial<ReviewFinding> & {
    path: string;
    line: number;
    severity: ReviewFinding['severity'];
    title: string;
    body: string;
  },
): ReviewFinding {
  return {
    path: overrides.path,
    line: overrides.line,
    severity: overrides.severity,
    title: overrides.title,
    body: overrides.body,
    ...(overrides.confidence ? { confidence: overrides.confidence } : {}),
    ...(overrides.suggestion ? { suggestion: overrides.suggestion } : {}),
    ...(overrides.reproductionSteps ? { reproductionSteps: overrides.reproductionSteps } : {}),
  };
}

function makeResult(overrides: Partial<ReviewResult> = {}): ReviewResult {
  return {
    outcome: overrides.outcome ?? 'success',
    summary: overrides.summary ?? 'Test summary',
    findings: overrides.findings ?? [],
    ...(overrides.walkthroughSummary ? { walkthroughSummary: overrides.walkthroughSummary } : {}),
    ...(overrides.riskSummary ? { riskSummary: overrides.riskSummary } : {}),
    ...(overrides.prComplexity ? { prComplexity: overrides.prComplexity } : {}),
    ...(overrides.diagnostics ? { diagnostics: overrides.diagnostics } : {}),
  };
}

const minimalRequest = {
  repository: 'test/repo',
  pullRequestNumber: 1,
  headSha: 'abc123',
  title: 'Test PR',
  body: '',
  diff: 'diff --git a/src/foo.ts b/src/foo.ts\n--- a/src/foo.ts\n+++ b/src/foo.ts\n@@ -1,3 +1,4 @@\n+import { bar } from "./bar";\n const x = 1;\n const y = 2;\n const z = 3;',
};

// ---------------------------------------------------------------------------
// Group 1: Severity tiers schema validation
// ---------------------------------------------------------------------------

describe('Group 1: severity tiers schema validation', () => {
  it('parses all 5 severity tiers correctly', () => {
    const severities = ['critical', 'high', 'medium', 'low', 'nit'] as const;

    for (const severity of severities) {
      const result = reviewFindingSchema.safeParse({
        path: 'src/file.ts',
        line: 10,
        severity,
        title: `${severity} finding`,
        body: `This is a ${severity} finding`,
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.severity).toBe(severity);
      }
    }
  });

  it('backward compat: old 3 tiers (low, medium, high) still parse', () => {
    const oldSeverities = ['low', 'medium', 'high'] as const;

    for (const severity of oldSeverities) {
      const result = reviewFindingSchema.safeParse({
        path: 'src/file.ts',
        line: 5,
        severity,
        title: 'Old finding',
        body: 'Backward compat check',
      });

      expect(result.success).toBe(true);
    }
  });

  it('rejects invalid severity values', () => {
    const invalidSeverities = ['warning', 'error', 'info', 'blocker', 'CRITICAL', 'HIGH', ''];

    for (const severity of invalidSeverities) {
      const result = reviewFindingSchema.safeParse({
        path: 'src/file.ts',
        line: 10,
        severity,
        title: 'Bad severity',
        body: 'Should fail',
      });

      expect(result.success).toBe(false);
    }
  });

  it('severityRank orders critical=0, high=1, medium=2, low=3, nit=4', () => {
    expect(severityRank.critical).toBe(0);
    expect(severityRank.high).toBe(1);
    expect(severityRank.medium).toBe(2);
    expect(severityRank.low).toBe(3);
    expect(severityRank.nit).toBe(4);
  });

  it('severityRank sorts correctly when used as a comparator', () => {
    const severities: Array<keyof typeof severityRank> = [
      'nit',
      'medium',
      'critical',
      'low',
      'high',
    ];
    const sorted = [...severities].sort((a, b) => severityRank[a] - severityRank[b]);

    expect(sorted).toEqual(['critical', 'high', 'medium', 'low', 'nit']);
  });
});

// ---------------------------------------------------------------------------
// Group 2: reproductionSteps schema
// ---------------------------------------------------------------------------

describe('Group 2: reproductionSteps schema', () => {
  it('parses finding with reproductionSteps', () => {
    const result = reviewFindingSchema.safeParse({
      path: 'src/auth.ts',
      line: 42,
      severity: 'critical',
      title: 'SQL injection',
      body: 'Unsanitized input in query',
      reproductionSteps:
        '1. Send a POST to /login with username containing a single quote\n2. Observe the raw SQL error in the response',
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reproductionSteps).toContain('POST to /login');
    }
  });

  it('parses finding without reproductionSteps', () => {
    const result = reviewFindingSchema.safeParse({
      path: 'src/auth.ts',
      line: 42,
      severity: 'medium',
      title: 'Missing error handling',
      body: 'No catch around async call',
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reproductionSteps).toBeUndefined();
    }
  });

  it('rejects empty string reproductionSteps', () => {
    const result = reviewFindingSchema.safeParse({
      path: 'src/auth.ts',
      line: 42,
      severity: 'high',
      title: 'Bad thing',
      body: 'Something bad',
      reproductionSteps: '',
    });

    expect(result.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Group 3: prComplexity schema
// ---------------------------------------------------------------------------

describe('Group 3: prComplexity schema', () => {
  it('parses ReviewResult with prComplexity', () => {
    const result = reviewResultSchema.safeParse({
      summary: 'All good',
      outcome: 'neutral',
      findings: [],
      prComplexity: {
        fileCount: 5,
        totalAdditions: 120,
        totalDeletions: 30,
        concernCount: 2,
        verdict: 'Well-scoped PR touching auth and config layers.',
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.prComplexity).toEqual({
        fileCount: 5,
        totalAdditions: 120,
        totalDeletions: 30,
        concernCount: 2,
        verdict: 'Well-scoped PR touching auth and config layers.',
      });
    }
  });

  it('parses ReviewResult without prComplexity', () => {
    const result = reviewResultSchema.safeParse({
      summary: 'All good',
      outcome: 'neutral',
      findings: [],
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.prComplexity).toBeUndefined();
    }
  });

  it('rejects partial prComplexity — missing verdict', () => {
    const result = reviewResultSchema.safeParse({
      summary: 'All good',
      outcome: 'neutral',
      findings: [],
      prComplexity: {
        fileCount: 5,
        totalAdditions: 120,
        totalDeletions: 30,
        concernCount: 2,
      },
    });

    expect(result.success).toBe(false);
  });

  it('rejects partial prComplexity — missing fileCount', () => {
    const result = reviewResultSchema.safeParse({
      summary: 'All good',
      outcome: 'neutral',
      findings: [],
      prComplexity: {
        totalAdditions: 120,
        totalDeletions: 30,
        concernCount: 2,
        verdict: 'Some verdict',
      },
    });

    expect(result.success).toBe(false);
  });

  it('rejects partial prComplexity — missing totalAdditions', () => {
    const result = reviewResultSchema.safeParse({
      summary: 'All good',
      outcome: 'neutral',
      findings: [],
      prComplexity: {
        fileCount: 5,
        totalDeletions: 30,
        concernCount: 2,
        verdict: 'Some verdict',
      },
    });

    expect(result.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Group 4: maxComments schema
// ---------------------------------------------------------------------------

describe('Group 4: maxComments schema', () => {
  it('parses policy with maxComments', () => {
    const result = reviewRequestSchema.safeParse({
      repository: 'test/repo',
      pullRequestNumber: 1,
      headSha: 'abc123',
      title: 'Test',
      body: '',
      diff: 'diff --git a/f.ts b/f.ts\n--- a/f.ts\n+++ b/f.ts\n@@ -1 +1 @@\n-old\n+new',
      reviewPolicy: {
        limits: {
          maxComments: 10,
        },
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reviewPolicy?.limits?.maxComments).toBe(10);
    }
  });

  it('parses policy without maxComments', () => {
    const result = reviewRequestSchema.safeParse({
      repository: 'test/repo',
      pullRequestNumber: 1,
      headSha: 'abc123',
      title: 'Test',
      body: '',
      diff: 'diff --git a/f.ts b/f.ts\n--- a/f.ts\n+++ b/f.ts\n@@ -1 +1 @@\n-old\n+new',
      reviewPolicy: {
        limits: {
          maxFiles: 50,
        },
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reviewPolicy?.limits?.maxComments).toBeUndefined();
    }
  });

  it('rejects maxComments with non-positive value', () => {
    const result = reviewRequestSchema.safeParse({
      repository: 'test/repo',
      pullRequestNumber: 1,
      headSha: 'abc123',
      title: 'Test',
      body: '',
      diff: 'diff --git a/f.ts b/f.ts\n--- a/f.ts\n+++ b/f.ts\n@@ -1 +1 @@\n-old\n+new',
      reviewPolicy: {
        limits: {
          maxComments: 0,
        },
      },
    });

    expect(result.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Group 5: Consensus engine
// ---------------------------------------------------------------------------

describe('Group 5: consensus engine', () => {
  const sharedFinding: ReviewFinding = {
    path: 'src/auth.ts',
    line: 10,
    severity: 'high',
    title: 'Missing null check',
    body: 'The user object may be null here.',
  };

  const sharedResult: ReviewResult = makeResult({
    outcome: 'success',
    summary: 'Found issues',
    findings: [sharedFinding],
    diagnostics: {
      provider: 'test-provider',
      model: 'test-model',
      latencyMs: 100,
      usage: { promptTokens: 500, completionTokens: 200, totalTokens: 700 },
    },
  });

  it('3 passes all agreeing on same findings → all findings survive', async () => {
    const engine = createConsensusReviewEngine({
      engine: createMockEngine([sharedResult, sharedResult, sharedResult]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.title).toBe('Missing null check');
    expect(result.outcome).toBe('success');
  });

  it('finding in 1 of 3 passes → finding dropped at threshold 0.5', async () => {
    const resultWithFinding = sharedResult;
    const resultWithout = makeResult({ outcome: 'neutral', summary: 'Clean', findings: [] });

    const engine = createConsensusReviewEngine({
      engine: createMockEngine([resultWithFinding, resultWithout, resultWithout]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    expect(result.findings).toHaveLength(0);
  });

  it('finding in 2 of 3 passes (threshold 0.5) → finding survives', async () => {
    const resultWithFinding = sharedResult;
    const resultWithout = makeResult({ outcome: 'neutral', summary: 'Clean', findings: [] });

    const engine = createConsensusReviewEngine({
      engine: createMockEngine([resultWithFinding, resultWithFinding, resultWithout]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.title).toBe('Missing null check');
  });

  it('0 findings across all passes → neutral outcome', async () => {
    const emptyResult = makeResult({ outcome: 'neutral', summary: 'Nothing found', findings: [] });

    const engine = createConsensusReviewEngine({
      engine: createMockEngine([emptyResult, emptyResult, emptyResult]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    expect(result.findings).toHaveLength(0);
    expect(result.outcome).toBe('neutral');
  });

  it('handles pass failures gracefully — one pass throws', async () => {
    const engine = createConsensusReviewEngine({
      engine: createFailingEngine([sharedResult, new Error('Provider timeout'), sharedResult]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    // 2 of 2 successful passes agree → finding survives (2/2 >= 0.5)
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.title).toBe('Missing null check');
  });

  it('all passes fail → failure outcome with error diagnostics', async () => {
    const engine = createConsensusReviewEngine({
      engine: createFailingEngine([new Error('fail'), new Error('fail'), new Error('fail')]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    expect(result.outcome).toBe('failure');
    expect(result.diagnostics?.errorCode).toBe('PROVIDER_REQUEST_FAILED');
    expect(result.diagnostics?.warnings).toContain(
      'All review passes failed during consensus review',
    );
  });

  it('consensus diagnostics warning is added', async () => {
    const engine = createConsensusReviewEngine({
      engine: createMockEngine([sharedResult, sharedResult, sharedResult]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    expect(result.diagnostics?.warnings).toBeDefined();
    const consensusWarning = result.diagnostics!.warnings!.find((w) => w.startsWith('Consensus:'));
    expect(consensusWarning).toBeDefined();
    expect(consensusWarning).toContain('3-pass filter');
    expect(consensusWarning).toContain('threshold: 0.5');
  });

  it('token usage is summed across passes', async () => {
    const resultWithUsage = makeResult({
      outcome: 'success',
      summary: 'Found issues',
      findings: [sharedFinding],
      diagnostics: {
        provider: 'test-provider',
        model: 'test-model',
        usage: { promptTokens: 500, completionTokens: 200, totalTokens: 700 },
      },
    });

    const engine = createConsensusReviewEngine({
      engine: createMockEngine([resultWithUsage, resultWithUsage, resultWithUsage]),
      passCount: 3,
      threshold: 0.5,
    });

    const result = await engine.review(minimalRequest);

    expect(result.diagnostics?.usage?.promptTokens).toBe(1500);
    expect(result.diagnostics?.usage?.completionTokens).toBe(600);
    expect(result.diagnostics?.usage?.totalTokens).toBe(2100);
  });
});

// ---------------------------------------------------------------------------
// Group 6: Publisher comment budget
// ---------------------------------------------------------------------------

describe('Group 6: publisher comment budget', () => {
  const findings: ReviewFinding[] = [
    { path: 'src/foo.ts', line: 1, severity: 'low' as const, title: 'Low issue', body: 'Low body' },
    {
      path: 'src/foo.ts',
      line: 1,
      severity: 'critical' as const,
      title: 'Critical issue',
      body: 'Critical body',
    },
    {
      path: 'src/foo.ts',
      line: 1,
      severity: 'medium' as const,
      title: 'Medium issue',
      body: 'Medium body',
    },
  ];

  it('inline publisher sorts findings by severity (critical first)', async () => {
    const client = createMockInlineClient();
    const publisher = createInlineFindingPublisher({ client });

    const result = await publisher.publish({
      repository: minimalRequest.repository,
      pullRequestNumber: minimalRequest.pullRequestNumber,
      headSha: minimalRequest.headSha,
      reviewRequest: minimalRequest as any,
      reviewResult: makeResult({ findings }),
    });

    expect(result.inlineComments.length).toBe(3);

    // Verify the order of calls: critical → medium → low
    const calls = client.createReviewComment.mock.calls;
    expect(calls[0]![0].body).toContain('CRITICAL');
    expect(calls[1]![0].body).toContain('MEDIUM');
    expect(calls[2]![0].body).toContain('LOW');
  });

  it('inline publisher respects maxComments budget', async () => {
    const client = createMockInlineClient();
    const publisher = createInlineFindingPublisher({ client });

    const result = await publisher.publish({
      repository: minimalRequest.repository,
      pullRequestNumber: minimalRequest.pullRequestNumber,
      headSha: minimalRequest.headSha,
      reviewRequest: minimalRequest as any,
      reviewResult: makeResult({ findings }),
      maxComments: 2,
    });

    // Only 2 comments should be published (the 2 highest severity)
    expect(client.createReviewComment).toHaveBeenCalledTimes(2);
    const calls = client.createReviewComment.mock.calls;
    expect(calls[0]![0].body).toContain('CRITICAL');
    expect(calls[1]![0].body).toContain('MEDIUM');
  });

  it('inline publisher without maxComments publishes all findings', async () => {
    const client = createMockInlineClient();
    const publisher = createInlineFindingPublisher({ client });

    await publisher.publish({
      repository: minimalRequest.repository,
      pullRequestNumber: minimalRequest.pullRequestNumber,
      headSha: minimalRequest.headSha,
      reviewRequest: minimalRequest as any,
      reviewResult: makeResult({ findings }),
    });

    expect(client.createReviewComment).toHaveBeenCalledTimes(3);
  });

  it('inline publisher renders reproductionSteps in comment body', async () => {
    const client = createMockInlineClient();
    const publisher = createInlineFindingPublisher({ client });
    const findingsWithRepro: ReviewFinding[] = [
      {
        path: 'src/foo.ts',
        line: 1,
        severity: 'critical',
        title: 'SQL injection',
        body: 'Unsanitized input',
        reproductionSteps: '1. Send malicious input to /api/users\n2. Observe SQL error',
      },
    ];

    await publisher.publish({
      repository: minimalRequest.repository,
      pullRequestNumber: minimalRequest.pullRequestNumber,
      headSha: minimalRequest.headSha,
      reviewRequest: minimalRequest as any,
      reviewResult: makeResult({ findings: findingsWithRepro }),
    });

    const calls = client.createReviewComment.mock.calls;
    const body = calls[0]![0].body as string;
    expect(body).toContain('Reproduction Steps:');
    expect(body).toContain('Send malicious input to /api/users');
  });
});

// ---------------------------------------------------------------------------
// Group 7: CLI output renderer
// ---------------------------------------------------------------------------

describe('Group 7: CLI output renderer', () => {
  it('renders prComplexity section', () => {
    const result = makeResult({
      outcome: 'neutral',
      summary: 'Clean PR',
      findings: [],
      prComplexity: {
        fileCount: 3,
        totalAdditions: 45,
        totalDeletions: 12,
        concernCount: 1,
        verdict: 'Well-scoped change in a single functional area.',
      },
    });

    const output = renderLocalReviewResult(result);
    const plain = stripAnsi(output);

    expect(plain).toContain('Files: 3');
    expect(plain).toContain('+45');
    expect(plain).toContain('-12');
    expect(plain).toContain('Concerns: 1');
    expect(plain).toContain('Well-scoped change in a single functional area.');
  });

  it('sorts findings by severity (critical first, nit last)', () => {
    const result = makeResult({
      findings: [
        makeFinding({
          path: 'a.ts',
          line: 1,
          severity: 'nit',
          title: 'Nit finding',
          body: 'nit body',
        }),
        makeFinding({
          path: 'b.ts',
          line: 2,
          severity: 'critical',
          title: 'Critical finding',
          body: 'critical body',
        }),
        makeFinding({
          path: 'c.ts',
          line: 3,
          severity: 'low',
          title: 'Low finding',
          body: 'low body',
        }),
        makeFinding({
          path: 'd.ts',
          line: 4,
          severity: 'high',
          title: 'High finding',
          body: 'high body',
        }),
        makeFinding({
          path: 'e.ts',
          line: 5,
          severity: 'medium',
          title: 'Medium finding',
          body: 'medium body',
        }),
      ],
    });

    const output = renderLocalReviewResult(result);
    const plain = stripAnsi(output);
    const lines = plain.split('\n');
    const findingLines = lines.filter((l) => /^\S+ (CRITICAL|HIGH|MEDIUM|LOW|NIT)\b/.test(l));

    expect(findingLines[0]).toContain('CRITICAL');
    expect(findingLines[1]).toContain('HIGH');
    expect(findingLines[2]).toContain('MEDIUM');
    expect(findingLines[3]).toContain('LOW');
    expect(findingLines[4]).toContain('NIT');
  });

  it('renders reproductionSteps in finding output', () => {
    const result = makeResult({
      findings: [
        makeFinding({
          path: 'src/db.ts',
          line: 55,
          severity: 'critical',
          title: 'Race condition',
          body: 'Concurrent writes may corrupt state',
          reproductionSteps: 'Fire 10 concurrent POST requests to /api/write',
        }),
      ],
    });

    const output = renderLocalReviewResult(result);

    expect(output).toContain('Repro: Fire 10 concurrent POST requests to /api/write');
  });

  it('backward compat: result without new optional fields renders correctly', () => {
    const result: ReviewResult = {
      outcome: 'success',
      summary: 'Found one issue',
      findings: [
        {
          path: 'src/file.ts',
          line: 10,
          severity: 'high',
          title: 'Null pointer',
          body: 'Possible null dereference',
        },
      ],
    };

    const output = renderLocalReviewResult(result);
    const plain = stripAnsi(output);

    expect(plain).toContain('OpenReview');
    expect(plain).toContain('passed');
    expect(plain).toContain('Found one issue');
    expect(plain).toContain('HIGH');
    expect(plain).toContain('Null pointer');
    // Should not contain sections for absent optional fields
    expect(plain).not.toContain('Walkthrough Summary:');
    expect(plain).not.toContain('Risk Summary:');
  });
});

// ---------------------------------------------------------------------------
// Group 8: Prompt contract
// ---------------------------------------------------------------------------

describe('Group 8: prompt contract', () => {
  it('REVIEW_OUTPUT_CONTRACT includes all 5 severity tiers', () => {
    expect(REVIEW_OUTPUT_CONTRACT).toContain("'critical'");
    expect(REVIEW_OUTPUT_CONTRACT).toContain("'high'");
    expect(REVIEW_OUTPUT_CONTRACT).toContain("'medium'");
    expect(REVIEW_OUTPUT_CONTRACT).toContain("'low'");
    expect(REVIEW_OUTPUT_CONTRACT).toContain("'nit'");
  });

  it('REVIEW_OUTPUT_CONTRACT includes severity tier descriptions', () => {
    expect(REVIEW_OUTPUT_CONTRACT).toContain('critical:');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('high:');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('medium:');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('low:');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('nit:');
  });

  it('REVIEW_OUTPUT_CONTRACT includes reproductionSteps', () => {
    expect(REVIEW_OUTPUT_CONTRACT).toContain('reproductionSteps');
  });

  it('REVIEW_OUTPUT_CONTRACT includes prComplexity', () => {
    expect(REVIEW_OUTPUT_CONTRACT).toContain('prComplexity');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('fileCount');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('totalAdditions');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('totalDeletions');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('concernCount');
    expect(REVIEW_OUTPUT_CONTRACT).toContain('verdict');
  });
});
