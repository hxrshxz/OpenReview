import { describe, expect, it } from 'vitest';

import { assemblePromptRules, type LearnedRuleInput } from '../../src/review/prompt-rules.js';
import { buildReviewPrompt } from '../../src/review/prompt.js';
import type { ReviewRequest } from '../../src/review/contracts.js';

// ---------------------------------------------------------------------------
// assemblePromptRules
// ---------------------------------------------------------------------------

describe('assemblePromptRules', () => {
  it('assembles static repo rules as highest-precedence packets', () => {
    const packets = assemblePromptRules({
      repoRules: ['Always check for null', 'No console.log in production code'],
    });

    expect(packets).toHaveLength(2);
    expect(packets[0]).toEqual({
      source: 'static_repo_rule',
      precedence: 1,
      content: 'Always check for null',
    });
    expect(packets[1]).toEqual({
      source: 'static_repo_rule',
      precedence: 1,
      content: 'No console.log in production code',
    });
  });

  it('assembles learned rules from gotcha entries with confidence and scope', () => {
    const learnedRules: LearnedRuleInput[] = [
      {
        directive: 'SUPPRESS',
        category: 'false_positive',
        title: 'Unused import in test files',
        description: 'Test files often have unused imports for type mocking',
        filePattern: '**/*.test.ts',
        confidence: 0.85,
      },
      {
        directive: 'CAUTION',
        category: 'convention',
        title: 'Use readonly arrays',
        description: 'Prefer readonly arrays in interfaces',
      },
    ];

    const packets = assemblePromptRules({ learnedRules });

    expect(packets).toHaveLength(2);
    expect(packets[0]).toEqual({
      source: 'learned_preference',
      precedence: 2,
      content:
        '[SUPPRESS] false_positive: Unused import in test files — Test files often have unused imports for type mocking',
      scope: '**/*.test.ts',
      confidence: 0.85,
    });
    expect(packets[1]).toEqual({
      source: 'learned_preference',
      precedence: 2,
      content: '[CAUTION] convention: Use readonly arrays — Prefer readonly arrays in interfaces',
    });
  });

  it('assembles session context as a single packet', () => {
    const packets = assemblePromptRules({
      sessionContext: 'User requested a security-focused review',
    });

    expect(packets).toHaveLength(1);
    expect(packets[0]).toEqual({
      source: 'session_context',
      precedence: 3,
      content: 'User requested a security-focused review',
    });
  });

  it('assembles task context as a single packet', () => {
    const packets = assemblePromptRules({
      taskContext: 'Focus on the auth module changes',
    });

    expect(packets).toHaveLength(1);
    expect(packets[0]).toEqual({
      source: 'task_context',
      precedence: 4,
      content: 'Focus on the auth module changes',
    });
  });

  it('sorts packets by precedence (lower number = higher priority)', () => {
    const packets = assemblePromptRules({
      taskContext: 'task info',
      sessionContext: 'session info',
      repoRules: ['repo rule'],
      learnedRules: [
        {
          directive: 'SUPPRESS',
          category: 'test',
          title: 'learned rule',
          description: 'desc',
        },
      ],
    });

    expect(packets).toHaveLength(4);
    expect(packets[0]!.source).toBe('static_repo_rule');
    expect(packets[1]!.source).toBe('learned_preference');
    expect(packets[2]!.source).toBe('session_context');
    expect(packets[3]!.source).toBe('task_context');
  });

  it('returns empty array when no sources are provided', () => {
    const packets = assemblePromptRules({});
    expect(packets).toEqual([]);
  });

  it('skips empty and whitespace-only rules', () => {
    const packets = assemblePromptRules({
      repoRules: ['', '  ', 'Valid rule'],
      sessionContext: '   ',
    });

    expect(packets).toHaveLength(1);
    expect(packets[0]!.content).toBe('Valid rule');
  });

  it('handles all sources combined', () => {
    const packets = assemblePromptRules({
      repoRules: ['Rule A', 'Rule B'],
      learnedRules: [
        {
          directive: 'CONVENTION',
          category: 'style',
          title: 'Use camelCase',
          description: 'Variables should be camelCase',
          confidence: 0.92,
        },
      ],
      sessionContext: 'Security review requested',
      taskContext: 'Check webhook handler',
    });

    expect(packets).toHaveLength(5);
    // Verify order by precedence
    const sources = packets.map((p) => p.source);
    expect(sources).toEqual([
      'static_repo_rule',
      'static_repo_rule',
      'learned_preference',
      'session_context',
      'task_context',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Prompt rendering: impact context and prompt rules
// ---------------------------------------------------------------------------

const baseRequest: ReviewRequest = {
  repository: 'test/repo',
  pullRequestNumber: 1,
  headSha: 'abc123',
  title: 'Test PR',
  body: 'Test body',
  diff: [
    'diff --git a/src/auth.ts b/src/auth.ts',
    'index 1111111..2222222 100644',
    '--- a/src/auth.ts',
    '+++ b/src/auth.ts',
    '@@ -1,2 +1,4 @@',
    '-verify()',
    '+verifySignature(sig, body)',
  ].join('\n'),
};

describe('prompt rendering with impact context', () => {
  it('renders impact analysis section when impactContext is present', () => {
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
        dependencyChains: [
          'handleWebhook -> function verifySignature',
          'function verifySignature -> computeHmac',
        ],
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('## Impact Analysis');
    expect(prompt.user).toContain('Affected modules: auth');
    expect(prompt.user).toContain('handleWebhook -> function verifySignature');
    expect(prompt.user).toContain('function verifySignature -> computeHmac');
    expect(prompt.user).toContain('function verifySignature');
    expect(prompt.user).toContain('callers: handleWebhook');
    expect(prompt.user).toContain('callees: computeHmac');
    expect(prompt.user).toContain('types: interface AuthConfig');
  });

  it('omits impact section when impactContext is absent', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.user).not.toContain('Impact Analysis');
  });

  it('omits impact section when slices and modules are empty', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      impactContext: {
        slices: [],
        affectedModules: [],
        dependencyChains: [],
      },
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).not.toContain('Impact Analysis');
  });
});

describe('prompt rendering with prompt rules', () => {
  it('renders review guidelines section with all packet types', () => {
    const request: ReviewRequest = {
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
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('## Review Guidelines');
    expect(prompt.user).toContain('### Follow these rules:');
    expect(prompt.user).toContain('No console.log allowed');
    expect(prompt.user).toContain('### Based on past reviews:');
    expect(prompt.user).toContain('[SUPPRESS] false_positive: Known safe pattern');
    expect(prompt.user).toContain('(confidence: 0.85)');
    expect(prompt.user).toContain('[scope: src/auth/**]');
    expect(prompt.user).toContain('### Current context:');
    expect(prompt.user).toContain('Security review mode');
    expect(prompt.user).toContain('### Task context:');
    expect(prompt.user).toContain('Focus on webhook code');
  });

  it('renders only static rules when other sources are absent', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      promptRules: [{ source: 'static_repo_rule', precedence: 1, content: 'Rule one' }],
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).toContain('## Review Guidelines');
    expect(prompt.user).toContain('### Follow these rules:');
    expect(prompt.user).toContain('Rule one');
    expect(prompt.user).not.toContain('### Based on past reviews:');
    expect(prompt.user).not.toContain('### Current context:');
    expect(prompt.user).not.toContain('### Task context:');
  });

  it('omits review guidelines section when promptRules is absent', () => {
    const prompt = buildReviewPrompt(baseRequest);
    expect(prompt.user).not.toContain('Review Guidelines');
  });

  it('omits review guidelines section when promptRules is empty', () => {
    const request: ReviewRequest = {
      ...baseRequest,
      promptRules: [],
    };

    const prompt = buildReviewPrompt(request);
    expect(prompt.user).not.toContain('Review Guidelines');
  });
});
