import { describe, expect, it, vi } from 'vitest';

import type { ReviewFinding } from '../../src/review/contracts.js';
import {
  parseReflectionResponse,
  parseVerificationOutcomes,
  reflectOnFindings,
} from '../../src/review/reflection.js';
import type { VerificationOutcome } from '../../src/review/finding-verifier.js';

function makeFinding(
  overrides: Partial<ReviewFinding> & Pick<ReviewFinding, 'title'>,
): ReviewFinding {
  return {
    path: 'src/example.ts',
    line: 10,
    severity: 'medium',
    body: 'Test body',
    ...overrides,
  };
}

describe('parseVerificationOutcomes', () => {
  it('parses supported, unsupported, and insufficient_evidence outcomes from JSON', () => {
    const raw = JSON.stringify([
      { index: 0, outcome: 'supported' },
      { index: 1, outcome: 'unsupported' },
      { index: 2, outcome: 'insufficient_evidence' },
    ]);

    expect(parseVerificationOutcomes(raw)).toEqual<VerificationOutcome[]>([
      { index: 0, outcome: 'supported' },
      { index: 1, outcome: 'unsupported' },
      { index: 2, outcome: 'insufficient_evidence' },
    ]);
  });

  it('tolerates fenced JSON and leading prose', () => {
    const raw = [
      'Verifier result follows:',
      '',
      '```json',
      '[{"index":0,"outcome":"supported"}]',
      '```',
      'Trailing note.',
    ].join('\n');

    expect(parseVerificationOutcomes(raw)).toEqual<VerificationOutcome[]>([
      { index: 0, outcome: 'supported' },
    ]);
  });

  it('ignores bracketed prose outside the JSON array', () => {
    const raw = ['Verifier result [draft]:', '[{"index":0,"outcome":"supported"}]', '[done]'].join(
      '\n',
    );

    expect(parseVerificationOutcomes(raw)).toEqual<VerificationOutcome[]>([
      { index: 0, outcome: 'supported' },
    ]);
  });

  it('returns null for malformed verifier JSON', () => {
    expect(parseVerificationOutcomes('{"index":0,"outcome":"supported"}')).toBeNull();
    expect(parseVerificationOutcomes('[{"index":0,"outcome":"maybe"}]')).toBeNull();
  });

  it('fails closed for mixed valid and invalid verifier entries', () => {
    const raw = JSON.stringify([
      { index: 0, outcome: 'supported' },
      { index: 1, outcome: 'maybe' },
    ]);

    expect(parseVerificationOutcomes(raw)).toBeNull();
    expect(
      parseReflectionResponse(raw, { mode: 'verification', threshold: 5, findingCount: 2 }),
    ).toBeNull();
  });

  it('preserves insufficient_evidence in compatibility parser output', () => {
    const raw = JSON.stringify([
      { index: 0, outcome: 'supported' },
      { index: 1, outcome: 'insufficient_evidence' },
      { index: 2, outcome: 'unsupported' },
    ]);

    expect(
      parseReflectionResponse(raw, { mode: 'verification', threshold: 5, findingCount: 3 }),
    ).toEqual([
      { index: 0, score: 5, verificationOutcome: 'supported' },
      { index: 1, score: 5, verificationOutcome: 'insufficient_evidence' },
      { index: 2, score: 4, verificationOutcome: 'unsupported' },
    ]);
  });

  it('prefers the first schema-matching verifier payload for verification mode', () => {
    const raw = [
      'Ignored metadata:',
      '[{"index":0,"score":9}]',
      'Verifier result:',
      '[{"index":0,"outcome":"supported"}]',
    ].join('\n');

    expect(
      parseReflectionResponse(raw, { mode: 'verification', threshold: 5, findingCount: 1 }),
    ).toEqual([{ index: 0, score: 5, verificationOutcome: 'supported' }]);
  });

  it('fails closed for duplicate verifier indices', () => {
    const raw = JSON.stringify([
      { index: 0, outcome: 'supported' },
      { index: 0, outcome: 'unsupported' },
    ]);

    expect(parseVerificationOutcomes(raw)).toBeNull();
    expect(
      parseReflectionResponse(raw, { mode: 'verification', threshold: 5, findingCount: 2 }),
    ).toBeNull();
  });
});

describe('reflectOnFindings verifier compatibility', () => {
  it('drops unsupported findings while preserving original order for kept findings', async () => {
    const findings = [
      makeFinding({ title: 'first', line: 10 }),
      makeFinding({ title: 'second', line: 20 }),
      makeFinding({ title: 'third', line: 30 }),
    ];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockResolvedValue(
        JSON.stringify([
          { index: 2, outcome: 'supported' },
          { index: 0, outcome: 'insufficient_evidence' },
          { index: 1, outcome: 'unsupported' },
        ]),
      ),
      scoreThreshold: 5,
      maxFindings: 10,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'third']);
    expect(result.dropped).toBe(1);
    expect(result.reflectionDiagnostics).toContain(
      'Dropped 1 finding(s) based on verifier outcome.',
    );
  });

  it('retains insufficient_evidence findings for later review stages', async () => {
    const findings = [makeFinding({ title: 'first' }), makeFinding({ title: 'second', line: 20 })];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockResolvedValue(
        JSON.stringify([
          {
            index: 1,
            outcome: 'supported',
            reason: 'Null access is visible in changed code',
            evidence: 'value.user.name',
          },
          {
            index: 0,
            outcome: 'insufficient_evidence',
            reason: 'Diff does not show the failing input path',
            evidence: 'The hunk only changes the success branch',
          },
        ]),
      ),
      scoreThreshold: 5,
      maxFindings: 10,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'second']);
    expect(result.dropped).toBe(0);
    expect(result.reflectionDiagnostics).toContain(
      'Parsed 2 verifier outcome(s) from reflection response.',
    );
    expect(result.reflectionDiagnostics).toContain(
      'Verifier outcome summary: 1 supported, 0 unsupported, 1 insufficient_evidence.',
    );
    expect(result.reflectionDiagnostics).toContain(
      'Finding 0 verifier insufficient_evidence: Diff does not show the failing input path | evidence: The hunk only changes the success branch',
    );
    expect(
      result.reflectionDiagnostics.filter((entry) =>
        entry.includes('verifier insufficient_evidence'),
      ),
    ).toHaveLength(1);
  });

  it('returns findings unchanged when the verifier call throws', async () => {
    const findings = [
      makeFinding({ title: 'first', line: 10 }),
      makeFinding({ title: 'second', line: 20 }),
    ];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockRejectedValue(new Error('verifier offline')),
      maxFindings: 10,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'second']);
    expect(result.dropped).toBe(0);
    expect(result.reflectionDiagnostics).toEqual([
      'Reflection LLM call failed: verifier offline. Returning all findings unchanged.',
    ]);
  });

  it('keeps all findings on verifier call failure even when findings exceed maxFindings', async () => {
    const findings = [
      makeFinding({ title: 'first', line: 10 }),
      makeFinding({ title: 'second', line: 20 }),
      makeFinding({ title: 'third', line: 30 }),
    ];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockRejectedValue(new Error('verifier offline')),
      maxFindings: 2,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'second', 'third']);
    expect(result.dropped).toBe(0);
    expect(result.reflectionDiagnostics).toEqual([
      'Reflection LLM call failed: verifier offline. Returning all findings unchanged.',
    ]);
  });

  it('returns findings unchanged when the verifier response is malformed', async () => {
    const findings = [makeFinding({ title: 'first' }), makeFinding({ title: 'second', line: 20 })];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockResolvedValue('{"outcome":"supported"}'),
      maxFindings: 10,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'second']);
    expect(result.dropped).toBe(0);
    expect(result.reflectionDiagnostics).toEqual([
      'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
    ]);
  });

  it('returns findings unchanged when verifier indices are out of range', async () => {
    const findings = [makeFinding({ title: 'first' }), makeFinding({ title: 'second', line: 20 })];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockResolvedValue(
        JSON.stringify([
          { index: 0, outcome: 'supported' },
          { index: 2, outcome: 'unsupported' },
        ]),
      ),
      maxFindings: 10,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'second']);
    expect(result.dropped).toBe(0);
    expect(result.reflectionDiagnostics).toEqual([
      'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
    ]);
  });

  it('treats partial verifier responses as malformed output', async () => {
    const findings = [
      makeFinding({ title: 'first', line: 10 }),
      makeFinding({ title: 'second', line: 20 }),
      makeFinding({ title: 'third', line: 30 }),
    ];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockResolvedValue(
        JSON.stringify([
          { index: 0, outcome: 'supported' },
          { index: 2, outcome: 'unsupported' },
        ]),
      ),
      maxFindings: 10,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'second', 'third']);
    expect(result.dropped).toBe(0);
    expect(result.reflectionDiagnostics).toEqual([
      'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
    ]);
  });

  it('treats score-only responses as malformed verifier output', async () => {
    const findings = [
      makeFinding({ title: 'first', line: 10 }),
      makeFinding({ title: 'second', line: 20 }),
      makeFinding({ title: 'third', line: 30 }),
    ];

    const result = await reflectOnFindings(findings, 'diff', {
      llmCall: vi.fn().mockResolvedValue(
        JSON.stringify([
          { index: 0, score: 8 },
          { index: 1, score: 4 },
          { index: 2, score: 7 },
        ]),
      ),
      scoreThreshold: 5,
      maxFindings: 10,
    });

    expect(result.findings.map((finding) => finding.title)).toEqual(['first', 'second', 'third']);
    expect(result.dropped).toBe(0);
    expect(result.reflectionDiagnostics).toEqual([
      'Failed to parse verifier outcomes from LLM response. Returning all findings unchanged.',
    ]);
  });
});
