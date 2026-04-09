import { describe, expect, it } from 'vitest';

import { computePromptBudget, estimateTokens } from '../../src/review/prompt-budget.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import type { ReviewRequest } from '../../src/review/contracts.js';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const minimalDiff = [
  'diff --git a/src/auth.ts b/src/auth.ts',
  'index 1111111..2222222 100644',
  '--- a/src/auth.ts',
  '+++ b/src/auth.ts',
  '@@ -1,2 +1,4 @@',
  '-verify()',
  '+verifySignature(sig, body)',
].join('\n');

const baseRequest: ReviewRequest = {
  repository: 'test/repo',
  pullRequestNumber: 1,
  headSha: 'abc123',
  title: 'Test PR',
  body: 'Test body',
  diff: minimalDiff,
};

function makeRequestWithAllSources(): ReviewRequest {
  return {
    ...baseRequest,
    promptRules: [
      { source: 'static_repo_rule', precedence: 1, content: 'No console.log allowed' },
      {
        source: 'learned_preference',
        precedence: 2,
        content: '[SUPPRESS] false_positive: Known safe pattern',
        confidence: 0.85,
        scope: 'src/auth/**',
      },
      { source: 'session_context', precedence: 3, content: 'Security review mode' },
      { source: 'task_context', precedence: 4, content: 'Focus on webhook code' },
    ],
    codebaseContext: {
      repository: 'test/repo',
      headSha: 'abc123',
      indexStatus: 'ready',
      relevantNodes: [
        { path: 'src/', type: 'directory', summary: 'Source root' },
        { path: 'src/auth.ts', type: 'file', summary: 'Auth module' },
      ],
    },
    impactContext: {
      slices: [
        {
          path: 'src/auth.ts',
          anchor: 'function verifySignature',
          callees: ['computeHmac'],
          callers: ['handleWebhook'],
          types: ['interface AuthConfig'],
        },
      ],
      affectedModules: ['auth'],
      dependencyChains: ['handleWebhook -> verifySignature'],
    },
    memoryContext: {
      repository: 'test/repo',
      headSha: 'abc123',
      generatedAt: '2026-04-08T00:00:00Z',
      summary: 'Repo uses strict null checks',
      sources: [{ path: 'docs/style.md', title: 'Style guide', excerpt: 'Strict null checks' }],
    },
    reviewPolicy: {
      instructions: 'Focus on security issues',
      security: { mode: 'standard' },
    },
    feedbackContext: {
      summary: 'Previous review had false positives on auth module',
      entries: [
        {
          category: 'false_positive',
          reason: 'Auth pattern is intentional',
          findingPath: 'src/auth.ts',
          findingLine: 10,
        },
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// estimateTokens
// ---------------------------------------------------------------------------

describe('estimateTokens', () => {
  it('estimates 1 token per 4 characters', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a'.repeat(100))).toBe(25);
  });

  it('rounds up fractional tokens', () => {
    expect(estimateTokens('ab')).toBe(1); // 2 / 4 = 0.5, ceil = 1
    expect(estimateTokens('abc')).toBe(1); // 3 / 4 = 0.75, ceil = 1
  });
});

// ---------------------------------------------------------------------------
// computePromptBudget — basic allocation
// ---------------------------------------------------------------------------

describe('computePromptBudget', () => {
  it('always includes mandatory buckets (mission, rubric, diff)', () => {
    const plan = computePromptBudget(baseRequest);

    const bucketNames = plan.buckets.map((b) => b.name);
    expect(bucketNames).toContain('mission');
    expect(bucketNames).toContain('rubric');
    expect(bucketNames).toContain('diff');
  });

  it('marks mandatory buckets with priority "mandatory"', () => {
    const plan = computePromptBudget(baseRequest);

    const mandatoryBuckets = plan.buckets.filter((b) => b.priority === 'mandatory');
    const mandatoryNames = mandatoryBuckets.map((b) => b.name);
    expect(mandatoryNames).toContain('mission');
    expect(mandatoryNames).toContain('rubric');
    expect(mandatoryNames).toContain('diff');
  });

  it('includes all optional buckets when all sources are present and budget allows', () => {
    const request = makeRequestWithAllSources();
    const plan = computePromptBudget(request);

    const bucketNames = plan.buckets.map((b) => b.name);
    expect(bucketNames).toContain('prompt_rules');
    expect(bucketNames).toContain('codebase_context');
    expect(bucketNames).toContain('impact_context');
    expect(bucketNames).toContain('memory_context');
    expect(bucketNames).toContain('instructions');
  });

  it('omits optional buckets when sources are missing', () => {
    const plan = computePromptBudget(baseRequest);

    const bucketNames = plan.buckets.map((b) => b.name);
    // Base request has no optional sources
    expect(bucketNames).not.toContain('prompt_rules');
    expect(bucketNames).not.toContain('codebase_context');
    expect(bucketNames).not.toContain('impact_context');
    expect(bucketNames).not.toContain('memory_context');
  });

  it('reports usedTokens as a positive number', () => {
    const plan = computePromptBudget(baseRequest);
    expect(plan.usedTokens).toBeGreaterThan(0);
  });

  it('reports totalBudget defaulting to 125k tokens', () => {
    const plan = computePromptBudget(baseRequest);
    expect(plan.totalBudget).toBe(125_000);
  });

  it('accepts a custom totalBudget', () => {
    const plan = computePromptBudget(baseRequest, { totalBudget: 50_000 });
    expect(plan.totalBudget).toBe(50_000);
  });

  it('reports empty truncated and omitted arrays when everything fits', () => {
    const plan = computePromptBudget(baseRequest);
    expect(plan.truncated).toEqual([]);
    expect(plan.omitted).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// computePromptBudget — budget pressure
// ---------------------------------------------------------------------------

describe('computePromptBudget under budget pressure', () => {
  it('omits optional buckets when budget is exhausted', () => {
    const request = makeRequestWithAllSources();
    // Set a very small budget so only mandatory buckets fit
    const plan = computePromptBudget(request, { totalBudget: 500 });

    const mandatoryBuckets = plan.buckets.filter((b) => b.priority === 'mandatory');
    expect(mandatoryBuckets.length).toBe(3); // mission, rubric, diff always present

    // At least some optional buckets should be omitted
    expect(plan.omitted.length).toBeGreaterThan(0);
  });

  it('mandatory buckets survive even with zero remaining budget for optional', () => {
    // Set budget to just barely fit mandatory buckets
    const plan = computePromptBudget(baseRequest, { totalBudget: 100 });

    const mandatoryNames = plan.buckets
      .filter((b) => b.priority === 'mandatory')
      .map((b) => b.name);
    expect(mandatoryNames).toContain('mission');
    expect(mandatoryNames).toContain('rubric');
    expect(mandatoryNames).toContain('diff');
  });

  it('truncates optional buckets that exceed their per-bucket cap', () => {
    // Create a large codebase context that will exceed the 30% cap
    const largeNodes = Array.from({ length: 500 }, (_, i) => ({
      path: `src/module-${i}/index.ts`,
      type: 'file' as const,
      summary: `Module ${i} with a long description that adds to the token count significantly to test budget caps`,
    }));

    const request: ReviewRequest = {
      ...baseRequest,
      codebaseContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        indexStatus: 'ready',
        relevantNodes: largeNodes,
      },
    };

    // Use a small budget to force cap application
    const plan = computePromptBudget(request, { totalBudget: 2000 });

    const codebaseBucket = plan.buckets.find((b) => b.name === 'codebase_context');
    if (codebaseBucket) {
      // If included, it should be truncated to approximately 30% of 2000 = 600 tokens
      // Allow headroom for the truncation notice suffix
      const tokens = estimateTokens(codebaseBucket.content);
      expect(tokens).toBeLessThanOrEqual(620);
      expect(plan.truncated).toContain('codebase_context');
    } else {
      // Or omitted entirely if there's no room after mandatory buckets
      expect(plan.omitted).toContain('codebase_context');
    }
  });

  it('large diff consumes most budget, pushing optional sections to be trimmed or omitted', () => {
    const largeDiff =
      'diff --git a/src/big.ts b/src/big.ts\n' +
      'index 1111111..2222222 100644\n' +
      '--- a/src/big.ts\n' +
      '+++ b/src/big.ts\n' +
      '@@ -1,2 +1,1000 @@\n' +
      '+// large diff line\n'.repeat(5000);

    const request: ReviewRequest = {
      ...makeRequestWithAllSources(),
      diff: largeDiff,
    };

    // First compute with unlimited budget to measure mandatory bucket sizes
    const unlimitedPlan = computePromptBudget(request);
    const mandatoryTokens = unlimitedPlan.buckets
      .filter((b) => b.priority === 'mandatory')
      .reduce((sum, b) => sum + estimateTokens(b.content), 0);

    // Set budget to barely fit mandatory + enough for only 1 small optional bucket
    const tightPlan = computePromptBudget(request, {
      totalBudget: mandatoryTokens + 50,
    });

    // Mandatory buckets still present
    const mandatoryNames = tightPlan.buckets
      .filter((b) => b.priority === 'mandatory')
      .map((b) => b.name);
    expect(mandatoryNames).toContain('mission');
    expect(mandatoryNames).toContain('rubric');
    expect(mandatoryNames).toContain('diff');

    // At least some optional buckets should be omitted or truncated
    const totalOptionalTrimmed = tightPlan.omitted.length + tightPlan.truncated.length;
    expect(totalOptionalTrimmed).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// computePromptBudget — precision mode
// ---------------------------------------------------------------------------

describe('computePromptBudget precision mode', () => {
  it('reduces per-bucket caps by 50% in precision mode', () => {
    const largeNodes = Array.from({ length: 200 }, (_, i) => ({
      path: `src/module-${i}/index.ts`,
      type: 'file' as const,
      summary: `Module ${i} description for cap testing`,
    }));

    const request: ReviewRequest = {
      ...baseRequest,
      codebaseContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        indexStatus: 'ready',
        relevantNodes: largeNodes,
      },
    };

    const normalPlan = computePromptBudget(request, { totalBudget: 10_000 });
    const precisionPlan = computePromptBudget(request, {
      totalBudget: 10_000,
      precisionMode: true,
    });

    const normalCb = normalPlan.buckets.find((b) => b.name === 'codebase_context');
    const precisionCb = precisionPlan.buckets.find((b) => b.name === 'codebase_context');

    // Precision mode should have a lower maxTokens cap
    if (normalCb && precisionCb) {
      expect(precisionCb.maxTokens).toBeLessThan(normalCb.maxTokens!);
      // Specifically 50% of normal
      expect(precisionCb.maxTokens).toBe(Math.floor(normalCb.maxTokens! * 0.5));
    }
  });

  it('filters out low-confidence learned rules in precision mode', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      promptRules: [
        { source: 'static_repo_rule', precedence: 1, content: 'Always check null' },
        {
          source: 'learned_preference',
          precedence: 2,
          content: 'High confidence rule',
          confidence: 0.9,
        },
        {
          source: 'learned_preference',
          precedence: 2,
          content: 'Low confidence rule',
          confidence: 0.3,
        },
        { source: 'session_context', precedence: 3, content: 'Session info' },
      ],
    };

    const normalPlan = computePromptBudget(request);
    const precisionPlan = computePromptBudget(request, { precisionMode: true });

    const normalRules = normalPlan.buckets.find((b) => b.name === 'prompt_rules');
    const precisionRules = precisionPlan.buckets.find((b) => b.name === 'prompt_rules');

    // Normal mode includes all rules
    expect(normalRules?.content).toContain('Low confidence rule');
    expect(normalRules?.content).toContain('High confidence rule');

    // Precision mode filters low-confidence learned rules
    expect(precisionRules?.content).toContain('High confidence rule');
    expect(precisionRules?.content).not.toContain('Low confidence rule');

    // Static rules and session rules still present in precision mode
    expect(precisionRules?.content).toContain('Always check null');
    expect(precisionRules?.content).toContain('Session info');
  });
});

// ---------------------------------------------------------------------------
// buildReviewPrompt backward compatibility
// ---------------------------------------------------------------------------

describe('buildReviewPrompt backward compatibility', () => {
  it('returns system, user, responseSchema, and structuredOutput', () => {
    const prompt = buildReviewPrompt(baseRequest);

    expect(prompt).toHaveProperty('system');
    expect(prompt).toHaveProperty('user');
    expect(prompt).toHaveProperty('responseSchema');
    expect(prompt).toHaveProperty('structuredOutput');
    expect(typeof prompt.system).toBe('string');
    expect(typeof prompt.user).toBe('string');
    expect(typeof prompt.responseSchema).toBe('string');
  });

  it('includes mission statement in system prompt', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.system).toContain('focused on high-signal bug and risk detection');
  });

  it('includes output contract in system prompt', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.system).toContain('The output must be valid JSON');
  });

  it('includes rubric (constraints and reasoning) in system prompt', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.system).toContain('## Constraints');
    expect(prompt.system).toContain('## Reasoning guidelines');
  });

  it('includes diff in user prompt', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.user).toContain(baseRequest.diff);
  });

  it('includes REMINDER closer in user prompt', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.user).toContain('REMINDER:');
  });

  it('includes changed file paths in user prompt', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.user).toContain(
      'Changed file paths (use EXACTLY these strings in finding.path, verbatim):\nsrc/auth.ts',
    );
  });

  it('includes rendering diagnostics', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.renderingDiagnostics).toBeDefined();
    expect(prompt.renderingDiagnostics!.sectionsRendered).toContain('mission');
    expect(prompt.renderingDiagnostics!.sectionsRendered).toContain('rubric');
    expect(prompt.renderingDiagnostics!.sectionsRendered).toContain('diff');
    expect(prompt.renderingDiagnostics!.totalTokenEstimate).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// buildReviewPrompt with optional context
// ---------------------------------------------------------------------------

describe('buildReviewPrompt with context sources', () => {
  it('renders impact analysis when impactContext is present', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      impactContext: {
        slices: [
          {
            path: 'src/auth.ts',
            anchor: 'function verifySignature',
            callees: ['computeHmac'],
            callers: ['handleWebhook'],
            types: ['interface AuthConfig'],
          },
        ],
        affectedModules: ['auth'],
        dependencyChains: ['handleWebhook -> function verifySignature'],
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('## Impact Analysis');
    expect(prompt.user).toContain('Affected modules: auth');
    expect(prompt.user).toContain('function verifySignature');
    expect(prompt.user).toContain('callers: handleWebhook');
    expect(prompt.user).toContain('callees: computeHmac');
    expect(prompt.user).toContain('types: interface AuthConfig');
  });

  it('renders review guidelines when promptRules are present', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      promptRules: [
        { source: 'static_repo_rule', precedence: 1, content: 'No console.log allowed' },
        {
          source: 'learned_preference',
          precedence: 2,
          content: '[SUPPRESS] false_positive: Known safe',
          confidence: 0.85,
          scope: 'src/auth/**',
        },
        { source: 'session_context', precedence: 3, content: 'Security review mode' },
        { source: 'task_context', precedence: 4, content: 'Focus on webhook code' },
      ],
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('## Review Guidelines');
    expect(prompt.user).toContain('### Follow these rules:');
    expect(prompt.user).toContain('No console.log allowed');
    expect(prompt.user).toContain('### Based on past reviews:');
    expect(prompt.user).toContain('(confidence: 0.85)');
    expect(prompt.user).toContain('[scope: src/auth/**]');
    expect(prompt.user).toContain('### Current context:');
    expect(prompt.user).toContain('### Task context:');
  });

  it('renders codebase context when present', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      codebaseContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        indexStatus: 'ready',
        relevantNodes: [{ path: 'src/', type: 'directory', summary: 'Source root' }],
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('## Codebase Context');
    expect(prompt.user).toContain('Index status: ready');
  });

  it('renders memory context when present', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      memoryContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        generatedAt: '2026-04-08T00:00:00Z',
        summary: 'Repo uses strict null checks',
        sources: [{ path: 'docs/style.md', title: 'Style guide', excerpt: 'Strict null checks' }],
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('Repo Memory:');
    expect(prompt.user).toContain('Repo uses strict null checks');
  });

  it('omits impact section when impactContext is absent', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.user).not.toContain('Impact Analysis');
  });

  it('omits review guidelines when promptRules is empty', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      promptRules: [],
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).not.toContain('Review Guidelines');
  });
});

// ---------------------------------------------------------------------------
// Task 10: Multi-source rendering diagnostics, truncation, and graceful handling
// ---------------------------------------------------------------------------

describe('prompt rendering diagnostics for all context sources', () => {
  it('returns rendering diagnostics with sectionsRendered tracking all present sources', () => {
    const request = makeRequestWithAllSources();
    const prompt = buildReviewPrompt(request);

    expect(prompt.renderingDiagnostics).toBeDefined();
    const diag = prompt.renderingDiagnostics!;

    // All optional sections should be rendered when present
    expect(diag.sectionsRendered).toContain('prompt_rules');
    expect(diag.sectionsRendered).toContain('codebase_context');
    expect(diag.sectionsRendered).toContain('impact_context');
    expect(diag.sectionsRendered).toContain('memory_context');
    expect(diag.sectionsRendered).toContain('instructions');
    // Mandatory sections always rendered
    expect(diag.sectionsRendered).toContain('mission');
    expect(diag.sectionsRendered).toContain('rubric');
    expect(diag.sectionsRendered).toContain('diff');
  });

  it('reports totalTokenEstimate as a reasonable positive number', () => {
    const request = makeRequestWithAllSources();
    const prompt = buildReviewPrompt(request);
    const diag = prompt.renderingDiagnostics!;

    expect(diag.totalTokenEstimate).toBeGreaterThan(100);
    expect(diag.totalTokenEstimate).toBeLessThan(200_000);
  });

  it('reports omitted sections when sources are absent', () => {
    // Bare request with no optional sources
    const prompt = buildReviewPrompt(baseRequest);
    const diag = prompt.renderingDiagnostics!;

    // No optional sections should be rendered for a minimal request
    expect(diag.sectionsRendered).not.toContain('prompt_rules');
    expect(diag.sectionsRendered).not.toContain('codebase_context');
    expect(diag.sectionsRendered).not.toContain('impact_context');
    expect(diag.sectionsRendered).not.toContain('memory_context');
  });
});

describe('prompt memory source truncation', () => {
  it('truncates memory sources to top 5 when more than 5 are present', () => {
    const manySources = Array.from({ length: 10 }, (_, i) => ({
      path: `docs/source-${i}.md`,
      title: `Source ${i}`,
      excerpt: `Content of source ${i} with important details.`,
    }));

    const request: ReviewRequest = {
      ...baseRequest,
      memoryContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        generatedAt: '2026-04-08T00:00:00Z',
        summary: 'Repo memory with many sources',
        sources: manySources,
      },
    };

    const prompt = buildReviewPrompt(request);

    // First 5 sources should be in the prompt
    for (let i = 0; i < 5; i++) {
      expect(prompt.user).toContain(`Source ${i}`);
    }
    // Sources 6-9 should not be individually present
    expect(prompt.user).toContain('additional sources truncated');
    // Source 5+ should be excluded from being individually rendered
    expect(prompt.user).not.toContain('Source 5 (docs/source-5.md)');
  });

  it('does not truncate when 5 or fewer sources are present', () => {
    const fewSources = Array.from({ length: 3 }, (_, i) => ({
      path: `docs/source-${i}.md`,
      title: `Source ${i}`,
      excerpt: `Content of source ${i}.`,
    }));

    const request: ReviewRequest = {
      ...baseRequest,
      memoryContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        generatedAt: '2026-04-08T00:00:00Z',
        summary: 'Repo memory with few sources',
        sources: fewSources,
      },
    };

    const prompt = buildReviewPrompt(request);

    for (let i = 0; i < 3; i++) {
      expect(prompt.user).toContain(`Source ${i}`);
    }
    expect(prompt.user).not.toContain('truncated');
  });
});

describe('prompt stale context handling', () => {
  it('includes freshness note for stale memory context', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      memoryContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        generatedAt: '2026-04-08T00:00:00Z',
        summary: 'Repo memory context',
        sources: [{ path: 'docs/style.md', title: 'Style guide', excerpt: 'Strict null checks' }],
        diagnostics: {
          candidateCount: 1,
          sourceCount: 1,
          selectionStatus: 'stale',
          reason: 'Memory head SHA does not match the active review head SHA.',
          activeHeadSha: 'def789',
        },
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('may be outdated');
    expect(prompt.user).toContain('stale');
  });

  it('renders stale index status note in codebase context', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      codebaseContext: {
        repository: 'test/repo',
        headSha: 'abc123',
        indexStatus: 'stale',
        relevantNodes: [{ path: 'src/', type: 'directory', summary: 'Source root' }],
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('stale');
    expect(prompt.user).toContain('may not reflect latest changes');
  });

  it('skips memory section entirely when memoryContext is absent', () => {
    const prompt = buildReviewPrompt(baseRequest);
    // No "Repo Memory:" section at all when no memory context
    expect(prompt.user).not.toContain('Repo Memory:');
  });

  it('skips impact section entirely when impactContext is absent', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.user).not.toContain('Impact Analysis');
  });
});

describe('prompt impact slice truncation', () => {
  it('truncates impact slices to 10 when more than 10 are present', () => {
    const manySlices = Array.from({ length: 15 }, (_, i) => ({
      path: `src/module-${i}.ts`,
      anchor: `function handler${i}`,
      callees: [`callee${i}`],
      callers: [`caller${i}`],
      types: [`Type${i}`],
    }));

    const request: ReviewRequest = {
      ...baseRequest,
      impactContext: {
        slices: manySlices,
        affectedModules: ['test'],
        dependencyChains: [],
      },
    };

    const prompt = buildReviewPrompt(request);

    // First 10 should be present
    expect(prompt.user).toContain('function handler0');
    expect(prompt.user).toContain('function handler9');
    // Slice 10+ should be absent
    expect(prompt.user).not.toContain('function handler10');
    expect(prompt.user).toContain('5 additional slices truncated');
  });

  it('does not add truncation notice when 10 or fewer slices', () => {
    const fewSlices = Array.from({ length: 5 }, (_, i) => ({
      path: `src/module-${i}.ts`,
      anchor: `function handler${i}`,
      callees: [],
      callers: [],
      types: [],
    }));

    const request: ReviewRequest = {
      ...baseRequest,
      impactContext: {
        slices: fewSlices,
        affectedModules: [],
        dependencyChains: [],
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).not.toContain('additional slices truncated');
  });
});
