import { describe, expect, it, vi } from 'vitest';
import stripAnsi from 'strip-ansi';

import {
  reviewFindingSchema,
  reviewResultSchema,
  reviewRequestSchema,
} from '../../src/review/schema.js';
import { createConsensusReviewEngine } from '../../src/review/consensus-engine.js';
import type { ReviewEngine, ReviewResult, ReviewFinding } from '../../src/review/review-engine.js';
import { severityRank } from '../../src/review/review-engine.js';
import { createInlineFindingPublisher } from '../../src/github/inline-publisher.js';
import { renderLocalReviewResult } from '../../src/cli/output-renderer.js';
import { REVIEW_OUTPUT_CONTRACT } from '../../src/review/prompt.js';
import { runReviewPipeline } from '../../src/review/review-pipeline.js';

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
    expect(calls[0]![0].body).toContain('Critical priority');
    expect(calls[1]![0].body).toContain('Medium priority');
    expect(calls[2]![0].body).toContain('Low priority');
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
    expect(calls[0]![0].body).toContain('Critical priority');
    expect(calls[1]![0].body).toContain('Medium priority');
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
    expect(body).toContain('Trigger:');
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

// ---------------------------------------------------------------------------
// Group 9: verifier-stage reflection pipeline
// ---------------------------------------------------------------------------

describe('Group 9: verifier-stage reflection pipeline', () => {
  it('drops unsupported findings before the quality filter runs', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'Unsupported claim',
            body: 'This issue is not actually present in the diff.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 20,
            severity: 'high',
            confidence: 'high',
            title: 'Supported claim',
            body: 'The changed branch can dereference undefined input.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockResolvedValue(
          JSON.stringify([
            { index: 0, outcome: 'unsupported' },
            { index: 1, outcome: 'supported' },
          ]),
        ),
        maxFindings: 10,
      },
    );

    expect(result.result.findings.map((finding) => finding.title)).toEqual(['Supported claim']);
    expect(result.reflectionDiagnostics).toEqual({
      dropped: 1,
      diagnostics: expect.arrayContaining([
        'Parsed 2 verifier outcome(s) from reflection response.',
        'Dropped 1 finding(s) based on verifier outcome.',
      ]),
    });
    expect(result.filterBreakdown?.total).toBe(0);
  });

  it('keeps insufficient_evidence findings in reflection but still subjects them to later quality filtering', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'Supported claim',
            body: 'The changed branch can dereference undefined input.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 20,
            severity: 'medium',
            confidence: 'high',
            title: 'Needs more evidence',
            body: 'This might be a problem, but the diff alone is inconclusive.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockResolvedValue(
          JSON.stringify([
            {
              index: 0,
              outcome: 'supported',
              reason: 'Changed branch dereferences nullable value',
              evidence: 'user.profile.name',
            },
            {
              index: 1,
              outcome: 'insufficient_evidence',
              reason: 'The diff does not include the failing caller path',
              evidence: 'Only the success case is changed',
            },
          ]),
        ),
        maxFindings: 10,
      },
    );

    expect(result.result.findings.map((finding) => finding.title)).toEqual([
      'Supported claim',
      'Needs more evidence',
    ]);
    expect(result.reflectionDiagnostics).toEqual({
      dropped: 0,
      diagnostics: expect.arrayContaining([
        'Parsed 2 verifier outcome(s) from reflection response.',
        'Verifier outcome summary: 1 supported, 0 unsupported, 1 insufficient_evidence.',
        'Finding 1 verifier insufficient_evidence: The diff does not include the failing caller path | evidence: Only the success case is changed',
      ]),
    });
    expect(result.verifierFindings).toEqual([
      {
        finding: result.result.findings[0],
        outcome: 'supported',
        reason: 'Changed branch dereferences nullable value',
        evidence: 'user.profile.name',
      },
      {
        finding: result.result.findings[1],
        outcome: 'insufficient_evidence',
        reason: 'The diff does not include the failing caller path',
        evidence: 'Only the success case is changed',
      },
    ]);
    expect(result.filterBreakdown?.confidence).toBe(0);
  });

  it('preserves findings unchanged when the verifier call fails', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'First claim',
            body: 'This issue is present.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 20,
            severity: 'high',
            confidence: 'high',
            title: 'Second claim',
            body: 'This issue is also present.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockRejectedValue(new Error('verifier offline')),
        maxFindings: 10,
      },
    );

    expect(result.result.findings.map((finding) => finding.title)).toEqual([
      'First claim',
      'Second claim',
    ]);
    expect(result.reflectionDiagnostics).toEqual({
      dropped: 0,
      diagnostics: [
        'Reflection LLM call failed: verifier offline. Returning all findings unchanged.',
      ],
    });
    expect(result.result.diagnostics?.warnings).toContain(
      'Reflection LLM call failed: verifier offline. Returning all findings unchanged.',
    );
  });

  it('preserves all findings on verifier failure even when maxFindings is lower', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'First claim',
            body: 'This issue is present.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 20,
            severity: 'high',
            confidence: 'high',
            title: 'Second claim',
            body: 'This issue is also present.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 30,
            severity: 'high',
            confidence: 'high',
            title: 'Third claim',
            body: 'This issue is still present.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockRejectedValue(new Error('verifier offline')),
        maxFindings: 2,
      },
    );

    expect(result.result.findings.map((finding) => finding.title)).toEqual([
      'First claim',
      'Second claim',
      'Third claim',
    ]);
    expect(result.reflectionDiagnostics).toEqual({
      dropped: 0,
      diagnostics: [
        'Reflection LLM call failed: verifier offline. Returning all findings unchanged.',
      ],
    });
  });

  it('treats partial verifier responses as soft failure and preserves findings', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'First claim',
            body: 'This issue is present.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 20,
            severity: 'high',
            confidence: 'high',
            title: 'Second claim',
            body: 'This issue is also present.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 30,
            severity: 'high',
            confidence: 'high',
            title: 'Third claim',
            body: 'This issue is still present.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockResolvedValue(
          JSON.stringify([
            { index: 0, outcome: 'supported' },
            { index: 2, outcome: 'unsupported' },
          ]),
        ),
        maxFindings: 10,
      },
    );

    expect(result.result.findings.map((finding) => finding.title)).toEqual([
      'First claim',
      'Second claim',
      'Third claim',
    ]);
    expect(result.reflectionDiagnostics).toEqual({
      dropped: 0,
      diagnostics: [
        'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
      ],
    });
    expect(result.result.diagnostics?.warnings).toContain(
      'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
    );
  });

  it('treats score-only verifier responses as malformed output and preserves findings', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'First claim',
            body: 'This issue is present.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 20,
            severity: 'high',
            confidence: 'high',
            title: 'Second claim',
            body: 'This issue is also present.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockResolvedValue(
          JSON.stringify([
            { index: 0, score: 9 },
            { index: 1, score: 1 },
          ]),
        ),
        maxFindings: 10,
      },
    );

    expect(result.result.findings.map((finding) => finding.title)).toEqual([
      'First claim',
      'Second claim',
    ]);
    expect(result.reflectionDiagnostics).toEqual({
      dropped: 0,
      diagnostics: [
        'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
      ],
    });
  });
});

// ---------------------------------------------------------------------------
// Group 10: PipelineDiagnostics contract
// ---------------------------------------------------------------------------

describe('Group 10: PipelineDiagnostics populated by pipeline', () => {
  it('diagnostics are populated with verifier outcome counts when verifier runs', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'First issue',
            body: 'First body.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 20,
            severity: 'high',
            confidence: 'high',
            title: 'Second issue',
            body: 'Second body.',
          }),
          makeFinding({
            path: 'src/app.ts',
            line: 30,
            severity: 'high',
            confidence: 'high',
            title: 'Third issue',
            body: 'Third body.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockResolvedValue(
          JSON.stringify([
            { index: 0, outcome: 'supported' },
            { index: 1, outcome: 'unsupported' },
            { index: 2, outcome: 'insufficient_evidence' },
          ]),
        ),
        maxFindings: 10,
      },
    );

    expect(result.diagnostics).toBeDefined();
    expect(result.diagnostics!.verifierOutcomes).toEqual({
      supported: 1,
      unsupported: 0, // unsupported findings are dropped before verifierFindings
      skipped: 1,
      error: 0,
    });
  });

  it('suppression breakdown counts match actual filter and verifier decisions', async () => {
    const findings = [
      makeFinding({
        path: 'src/app.ts',
        line: 10,
        severity: 'high',
        confidence: 'high',
        title: 'Real bug',
        body: 'A real bug in the code.',
      }),
      makeFinding({
        path: 'src/app.ts',
        line: 20,
        severity: 'high',
        confidence: 'high',
        title: 'Hallucinated',
        body: 'Not supported by the diff.',
      }),
    ];

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockResolvedValue(
          JSON.stringify([
            { index: 0, outcome: 'supported' },
            { index: 1, outcome: 'unsupported' },
          ]),
        ),
        maxFindings: 10,
      },
    );

    expect(result.diagnostics).toBeDefined();
    expect(result.diagnostics!.suppressionBreakdown.reflection).toBe(1);
  });

  it('publication budget tracks total, selected, and overflow', async () => {
    const findings = Array.from({ length: 12 }, (_, i) =>
      makeFinding({
        path: `src/file${i}.ts`,
        line: i + 1,
        severity: 'medium',
        confidence: 'high',
        title: `Finding ${i}`,
        body: `Body ${i}.`,
      }),
    );

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        maxFindings: 5,
      },
    );

    expect(result.diagnostics).toBeDefined();
    const budget = result.diagnostics!.publicationBudget;
    expect(budget.total).toBe(12);
    expect(budget.selected).toBeLessThanOrEqual(5);
    expect(budget.overflow).toBeGreaterThanOrEqual(0);
    expect(
      budget.selected + budget.overflow + (result.filterBreakdown?.total ?? 0),
    ).toBeLessThanOrEqual(budget.total);
  });

  it('diagnostics are present but optional — pipeline works without verifier', async () => {
    const reviewEngine = createMockEngine([
      makeResult({
        findings: [
          makeFinding({
            path: 'src/app.ts',
            line: 10,
            severity: 'high',
            confidence: 'high',
            title: 'Simple finding',
            body: 'A simple finding body.',
          }),
        ],
      }),
    ]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      { reviewEngine, maxFindings: 10 },
    );

    // Pipeline should still succeed and return diagnostics even without verifier
    expect(result.result.findings).toHaveLength(1);
    expect(result.diagnostics).toBeDefined();
    expect(result.diagnostics!.verifierOutcomes).toEqual({
      supported: 0,
      unsupported: 0,
      skipped: 0,
      error: 0,
    });
  });

  it('overflowSummary is set when findings exceed publication budget after filtering', async () => {
    // Create many medium findings that will survive quality filter but exceed maxFindings
    const findings = Array.from({ length: 10 }, (_, i) =>
      makeFinding({
        path: `src/file${i}.ts`,
        line: i + 1,
        severity: 'high',
        confidence: 'high',
        title: `Critical finding ${i}`,
        body: `Important bug ${i}.`,
      }),
    );

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      { reviewEngine, maxFindings: 3 },
    );

    expect(result.diagnostics).toBeDefined();
    if (result.diagnostics!.publicationBudget.overflow > 0) {
      expect(result.diagnostics!.overflowSummary).toBeDefined();
      expect(result.diagnostics!.overflowSummary).toContain('exceeded the publication budget');
    }
  });
});

// ---------------------------------------------------------------------------
// Group 11: CLI renderer renders budget plan and overflow
// ---------------------------------------------------------------------------

describe('Group 11: CLI renderer with budget plan', () => {
  it('shows "Published N findings (M overflow)" header when budget plan is present', () => {
    const selected = [
      makeFinding({ path: 'a.ts', line: 1, severity: 'high', title: 'Bug A', body: 'body A' }),
      makeFinding({ path: 'b.ts', line: 2, severity: 'medium', title: 'Bug B', body: 'body B' }),
    ];
    const overflow = [
      makeFinding({ path: 'c.ts', line: 3, severity: 'low', title: 'Bug C', body: 'body C' }),
    ];
    const result = makeResult({ findings: selected });

    const output = renderLocalReviewResult(result, {
      budgetPlan: {
        softBudget: 3,
        hardMax: 12,
        selected,
        overflow,
        overflowSummary: '1 additional finding(s) available: 1 low',
      },
    });
    const plain = stripAnsi(output);

    expect(plain).toContain('Published 2 findings (1 overflow)');
  });

  it('shows overflow section with summary when overflow findings exist', () => {
    const selected = [
      makeFinding({ path: 'a.ts', line: 1, severity: 'high', title: 'Bug A', body: 'body A' }),
    ];
    const overflow = [
      makeFinding({ path: 'b.ts', line: 2, severity: 'medium', title: 'Bug B', body: 'body B' }),
      makeFinding({ path: 'c.ts', line: 3, severity: 'low', title: 'Bug C', body: 'body C' }),
    ];
    const result = makeResult({ findings: selected });

    const output = renderLocalReviewResult(result, {
      budgetPlan: {
        softBudget: 3,
        hardMax: 12,
        selected,
        overflow,
        overflowSummary: '2 additional finding(s) available: 1 medium, 1 low',
      },
    });
    const plain = stripAnsi(output);

    expect(plain).toContain('Overflow');
    expect(plain).toContain('2 additional finding(s) available: 1 medium, 1 low');
  });

  it('shows pipeline diagnostics in verbose mode', () => {
    const result = makeResult({
      findings: [
        makeFinding({ path: 'a.ts', line: 1, severity: 'high', title: 'Bug A', body: 'body A' }),
      ],
    });

    const output = renderLocalReviewResult(result, {
      verbose: true,
      pipelineDiagnostics: {
        verifierOutcomes: { supported: 1, unsupported: 0, skipped: 0, error: 0 },
        suppressionBreakdown: {
          blocklist: 0,
          qualityFilter: 1,
          actionability_gate: 0,
          evidence_gate: 0,
          reflection: 0,
          dedup: 0,
          historical: 0,
          reranker: 0,
        },
        publicationBudget: { total: 2, selected: 1, overflow: 1 },
        overflowSummary: '1 finding exceeded the publication budget',
      },
    });
    const plain = stripAnsi(output);

    expect(plain).toContain('Pipeline Diagnostics:');
    expect(plain).toContain('verifier: 1 supported');
    expect(plain).toContain('budget: total=2, selected=1, overflow=1');
  });

  it('backward compat: renders correctly without budget plan or pipeline diagnostics', () => {
    const result = makeResult({
      findings: [
        makeFinding({ path: 'a.ts', line: 1, severity: 'high', title: 'Bug A', body: 'body A' }),
      ],
    });

    const output = renderLocalReviewResult(result);
    const plain = stripAnsi(output);

    expect(plain).toContain('Bug A');
    expect(plain).not.toContain('Published');
    expect(plain).not.toContain('Overflow');
    expect(plain).not.toContain('Pipeline Diagnostics');
  });
});

// ---------------------------------------------------------------------------
// Group 12: Inline publisher uses budget plan
// ---------------------------------------------------------------------------

describe('Group 12: inline publisher with budget plan', () => {
  it('publishes only selected findings when budget plan is present', async () => {
    const client = createMockInlineClient();
    const publisher = createInlineFindingPublisher({ client });

    const selected: ReviewFinding[] = [
      makeFinding({
        path: 'src/foo.ts',
        line: 1,
        severity: 'critical',
        title: 'Critical issue',
        body: 'Critical body',
      }),
    ];
    const overflow: ReviewFinding[] = [
      makeFinding({
        path: 'src/foo.ts',
        line: 2,
        severity: 'low',
        title: 'Low issue',
        body: 'Low body',
      }),
      makeFinding({
        path: 'src/foo.ts',
        line: 3,
        severity: 'medium',
        title: 'Medium issue',
        body: 'Medium body',
      }),
    ];

    const allFindings = [...selected, ...overflow];

    await publisher.publish({
      repository: minimalRequest.repository,
      pullRequestNumber: minimalRequest.pullRequestNumber,
      headSha: minimalRequest.headSha,
      reviewRequest: minimalRequest as any,
      reviewResult: makeResult({ findings: allFindings }),
      budgetPlan: {
        softBudget: 3,
        hardMax: 12,
        selected,
        overflow,
        overflowSummary: '2 additional finding(s) available: 1 medium, 1 low',
      },
    });

    // Only 1 comment should be published (the selected finding)
    expect(client.createReviewComment).toHaveBeenCalledTimes(1);
    const calls = client.createReviewComment.mock.calls;
    expect(calls[0]![0].body).toContain('Critical priority');
  });

  it('falls back to full findings list when no budget plan is present', async () => {
    const client = createMockInlineClient();
    const publisher = createInlineFindingPublisher({ client });

    const allFindings: ReviewFinding[] = [
      makeFinding({
        path: 'src/foo.ts',
        line: 1,
        severity: 'critical',
        title: 'Critical issue',
        body: 'Critical body',
      }),
      makeFinding({
        path: 'src/foo.ts',
        line: 2,
        severity: 'low',
        title: 'Low issue',
        body: 'Low body',
      }),
    ];

    await publisher.publish({
      repository: minimalRequest.repository,
      pullRequestNumber: minimalRequest.pullRequestNumber,
      headSha: minimalRequest.headSha,
      reviewRequest: minimalRequest as any,
      reviewResult: makeResult({ findings: allFindings }),
    });

    // All findings published since no budget plan
    expect(client.createReviewComment).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Group 13: Compatibility boundary verification (Task 11)
// ---------------------------------------------------------------------------

describe('Group 13: compatibility boundary verification', () => {
  it('pipeline suppression stages produce correct breakdown counts', async () => {
    const findings = [
      // This will survive all stages
      makeFinding({
        path: 'src/foo.ts',
        line: 1,
        severity: 'high',
        confidence: 'high',
        title: 'Real bug',
        body: 'A real `bug` in the changed code.',
      }),
      // This will be dropped by verifier as unsupported
      makeFinding({
        path: 'src/bar.ts',
        line: 5,
        severity: 'high',
        confidence: 'high',
        title: 'Hallucinated',
        body: 'This issue is not present.',
      }),
      // This is low-severity and low-confidence — should be filtered by quality threshold
      makeFinding({
        path: 'src/baz.ts',
        line: 10,
        severity: 'nit',
        confidence: 'low',
        title: 'Consider renaming',
        body: 'Consider renaming this variable.',
      }),
    ];

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      {
        reviewEngine,
        reflectionLLMCall: vi.fn().mockResolvedValue(
          JSON.stringify([
            { index: 0, outcome: 'supported' },
            { index: 1, outcome: 'unsupported' },
            { index: 2, outcome: 'supported' },
          ]),
        ),
        maxFindings: 10,
      },
    );

    expect(result.diagnostics).toBeDefined();
    const diag = result.diagnostics!;

    // Verify verifier dropped one
    expect(diag.suppressionBreakdown.reflection).toBe(1);

    // The total suppressed count should match
    const totalSuppressed =
      diag.suppressionBreakdown.blocklist +
      diag.suppressionBreakdown.qualityFilter +
      diag.suppressionBreakdown.actionability_gate +
      diag.suppressionBreakdown.evidence_gate +
      diag.suppressionBreakdown.reflection +
      diag.suppressionBreakdown.dedup +
      diag.suppressionBreakdown.historical;

    // At least 1 suppressed (the unsupported one), possibly more from quality filter
    expect(totalSuppressed).toBeGreaterThanOrEqual(1);

    // Budget counts should be consistent
    // Note: budget.total counts findings entering the pipeline before quality filtering,
    // while selected + overflow counts findings that survived the quality filter.
    // Quality-filtered findings are tracked separately in suppressionBreakdown.
    const budget = diag.publicationBudget;
    expect(budget.total).toBeLessThanOrEqual(findings.length);
    expect(budget.selected).toBeGreaterThanOrEqual(0);
    expect(budget.overflow).toBeGreaterThanOrEqual(0);
    expect(budget.selected + budget.overflow).toBeLessThanOrEqual(budget.total);
  });

  it('pipeline works end-to-end without verifier and produces valid diagnostics', async () => {
    const findings = [
      makeFinding({
        path: 'src/foo.ts',
        line: 1,
        severity: 'high',
        confidence: 'high',
        title: 'Bug in code',
        body: 'A clear `bug` in the changed function.',
      }),
    ];

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    // No reflectionLLMCall — verifier does not run
    const result = await runReviewPipeline(
      { request: minimalRequest },
      { reviewEngine, maxFindings: 10 },
    );

    // Result is valid
    expect(result.result.findings).toHaveLength(1);
    expect(result.result.outcome).toBe('success');

    // Diagnostics are still present
    expect(result.diagnostics).toBeDefined();
    expect(result.diagnostics!.verifierOutcomes.supported).toBe(0);
    expect(result.diagnostics!.verifierOutcomes.unsupported).toBe(0);

    // All suppression counts should be zero
    expect(result.diagnostics!.suppressionBreakdown.reflection).toBe(0);
  });

  it('pipeline result is backward-compatible: filterBreakdown matches suppression', async () => {
    const findings = Array.from({ length: 5 }, (_, i) =>
      makeFinding({
        path: `src/file${i}.ts`,
        line: i + 1,
        severity: 'medium',
        confidence: 'high',
        title: `Finding ${i}`,
        body: `Body ${i}.`,
      }),
    );

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    const result = await runReviewPipeline(
      { request: minimalRequest },
      { reviewEngine, maxFindings: 3 },
    );

    // filterBreakdown (legacy) and diagnostics (new) should both be present
    expect(result.filterBreakdown).toBeDefined();
    expect(result.diagnostics).toBeDefined();

    // filterBreakdown.total should reflect quality-filter decisions
    const fb = result.filterBreakdown!;
    expect(fb.total).toBe(
      fb.confidence + fb.noise + (fb.actionability ?? 0) + (fb.evidence ?? 0) + fb.severity,
    );
  });
});

// ---------------------------------------------------------------------------
// Group 14: Reranker live integration in pipeline
// ---------------------------------------------------------------------------

describe('Group 14: reranker affects pipeline output ordering', () => {
  it('reranker reorders findings when governed memory suppressions are present on the request', async () => {
    const findings = [
      makeFinding({
        path: 'src/foo.ts',
        line: 10,
        severity: 'high',
        confidence: 'high',
        title: 'Missing null check',
        body: 'The user object may be null here.',
      }),
      makeFinding({
        path: 'src/bar.ts',
        line: 20,
        severity: 'high',
        confidence: 'high',
        title: 'Suppressed finding title',
        body: 'This finding should be demoted by the reranker.',
      }),
    ];

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    // Build a request with governed memory that has an active finding-scope suppression
    const requestWithGovernedMemory = {
      ...minimalRequest,
      governedMemoryContext: {
        staticRules: ['Always check nulls'],
        learnedGuidance: [],
        activeSuppressions: [
          {
            id: 'sup-1',
            repoId: 'test/repo',
            reason: 'known false positive',
            actor: 'maintainer',
            scope: 'finding' as const,
            status: 'active' as const,
            createdAt: '2026-04-01T00:00:00Z',
            title: 'Suppressed finding title',
          },
        ],
        diagnostics: {
          totalMemories: 1,
          activeSuppressions: 1,
          staleMemories: 0,
          contradictions: 0,
        },
      },
    };

    const result = await runReviewPipeline(
      { request: requestWithGovernedMemory },
      { reviewEngine, maxFindings: 10 },
    );

    // The suppressed finding should be removed or sorted after the non-suppressed finding
    // because the reranker marks it as suppressed via exact finding-scope suppression
    const titles = result.result.findings.map((f) => f.title);
    expect(titles).toContain('Missing null check');

    // The suppression breakdown should record the reranker suppression
    expect(result.diagnostics).toBeDefined();
    expect(result.diagnostics!.suppressionBreakdown).toBeDefined();
    // Reranker should have suppressed at least one finding
    expect(result.diagnostics!.suppressionBreakdown.reranker).toBeGreaterThanOrEqual(1);
  });

  it('reranker gracefully handles absent governed memory — no crash, findings unchanged', async () => {
    const findings = [
      makeFinding({
        path: 'src/foo.ts',
        line: 10,
        severity: 'high',
        confidence: 'high',
        title: 'Bug A',
        body: 'Real bug.',
      }),
      makeFinding({
        path: 'src/bar.ts',
        line: 20,
        severity: 'medium',
        confidence: 'high',
        title: 'Bug B',
        body: 'Another bug.',
      }),
    ];

    const reviewEngine = createMockEngine([makeResult({ findings })]);

    // No governed memory on request
    const result = await runReviewPipeline(
      { request: minimalRequest },
      { reviewEngine, maxFindings: 10 },
    );

    // Pipeline should work fine without governed memory
    expect(result.result.findings.length).toBeGreaterThanOrEqual(1);
    expect(result.diagnostics).toBeDefined();
  });
});
