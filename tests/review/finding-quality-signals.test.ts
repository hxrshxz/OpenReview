import { describe, expect, it } from 'vitest';

import type { ReviewFinding } from '../../src/review/contracts.js';
import {
  calibrateThresholds,
  deriveCategoryBucket,
  deriveLanguageBucket,
  deriveQualitySignals,
  lookupQualityThreshold,
  type FeedbackHistory,
  type QualityThresholdOverrides,
} from '../../src/review/finding-quality-signals.js';

function makeFinding(
  overrides: Partial<ReviewFinding> & Pick<ReviewFinding, 'severity'>,
): ReviewFinding {
  return {
    path: 'src/example.ts',
    line: 10,
    title: 'Test finding',
    body: 'Test body',
    ...overrides,
  };
}

describe('finding-quality-signals', () => {
  describe('deriveLanguageBucket', () => {
    it('derives language buckets from known source file extensions', () => {
      expect(deriveLanguageBucket('src/file.ts')).toBe('typescript');
      expect(deriveLanguageBucket('src/component.tsx')).toBe('typescript');
      expect(deriveLanguageBucket('src/file.js')).toBe('javascript');
      expect(deriveLanguageBucket('app/main.py')).toBe('python');
    });

    it('treats lockfiles separately and falls back to unknown', () => {
      expect(deriveLanguageBucket('package-lock.json')).toBe('lockfile');
      expect(deriveLanguageBucket('pnpm-lock.yaml')).toBe('lockfile');
      expect(deriveLanguageBucket('docs/README')).toBe('unknown');
    });
  });

  describe('deriveCategoryBucket', () => {
    it('uses security metadata and cues for security findings', () => {
      const finding = makeFinding({
        severity: 'medium',
        title: 'Potential SQL injection in query builder',
        body: 'Unsanitized user input reaches the database query.',
        cweId: 'CWE-89',
      });

      expect(deriveCategoryBucket(finding)).toBe('security');
    });

    it('maps reliability and maintainability cues before defaulting to correctness', () => {
      expect(
        deriveCategoryBucket(
          makeFinding({
            severity: 'medium',
            title: 'Retry loop can fail forever on timeout',
            body: 'The changed branch can hang indefinitely after a transient timeout.',
          }),
        ),
      ).toBe('reliability');

      expect(
        deriveCategoryBucket(
          makeFinding({
            severity: 'low',
            title: 'Rename helper for readability',
            body: 'The current helper name makes the branch harder to maintain.',
          }),
        ),
      ).toBe('maintainability');

      expect(
        deriveCategoryBucket(
          makeFinding({
            severity: 'high',
            title: 'Wrong branch returns the fallback result',
            body: 'The changed condition returns the wrong value when the cache is warm.',
          }),
        ),
      ).toBe('correctness');
    });
  });

  describe('lookupQualityThreshold', () => {
    it('falls back to severity defaults when no overrides are configured', () => {
      expect(
        lookupQualityThreshold(makeFinding({ severity: 'high' }), {
          language: 'typescript',
          category: 'correctness',
        }),
      ).toBe(0.55);

      expect(
        lookupQualityThreshold(makeFinding({ severity: 'low' }), {
          language: 'python',
          category: 'maintainability',
        }),
      ).toBe(0.75);

      expect(
        deriveQualitySignals(
          makeFinding({
            severity: 'medium',
            confidence: 'medium',
            title: 'Rename helper for readability',
            body: 'This helper could be improved for readability.',
            path: 'src/helpers.ts',
          }),
        ).threshold,
      ).toBe(0.6);
    });

    it('matches the plan precedence: repo, then language, then category, then severity', () => {
      const finding = makeFinding({ severity: 'medium' });
      const overrides = {
        repo: { threshold: 0.81 },
        byLanguage: {
          typescript: { threshold: 0.66 },
        },
        byCategory: {
          correctness: { threshold: 0.59 },
        },
      };

      expect(
        lookupQualityThreshold(
          finding,
          { language: 'unknown', category: 'reliability' },
          overrides,
        ),
      ).toBe(0.81);
      expect(
        lookupQualityThreshold(
          finding,
          { language: 'typescript', category: 'correctness' },
          overrides,
        ),
      ).toBe(0.81);
      expect(
        lookupQualityThreshold(
          finding,
          { language: 'javascript', category: 'correctness' },
          overrides,
        ),
      ).toBe(0.81);
      expect(
        lookupQualityThreshold(
          finding,
          { language: 'typescript', category: 'correctness' },
          {
            byLanguage: overrides.byLanguage,
            byCategory: overrides.byCategory,
          },
        ),
      ).toBe(0.66);
      expect(
        lookupQualityThreshold(
          finding,
          { language: 'javascript', category: 'correctness' },
          {
            byCategory: overrides.byCategory,
          },
        ),
      ).toBe(0.59);
    });
  });

  describe('deriveQualitySignals', () => {
    it('produces stable scores and pass decisions from finding confidence', () => {
      const likelyUseful = deriveQualitySignals(
        makeFinding({
          severity: 'high',
          confidence: 'medium',
          title: 'Authorization check can be bypassed',
          body: 'A crafted request skips the changed authorization branch and reaches protected data.',
          path: 'src/auth/guard.ts',
        }),
      );

      expect(likelyUseful.language).toBe('typescript');
      expect(likelyUseful.category).toBe('security');
      expect(likelyUseful.pTruePositive).toBeCloseTo(0.61, 2);
      expect(likelyUseful.pUseful).toBeCloseTo(0.69, 2);
      expect(likelyUseful.threshold).toBe(0.55);
      expect(likelyUseful.passesThreshold).toBe(true);

      const noisyLowConfidence = deriveQualitySignals(
        makeFinding({
          severity: 'low',
          confidence: 'low',
          title: 'Rename helper for readability',
          body: 'This name could be improved for readability.',
          path: 'scripts/lint.js',
        }),
      );

      expect(noisyLowConfidence.language).toBe('javascript');
      expect(noisyLowConfidence.category).toBe('maintainability');
      expect(noisyLowConfidence.pTruePositive).toBeCloseTo(0.29, 2);
      expect(noisyLowConfidence.pUseful).toBeCloseTo(0.37, 2);
      expect(noisyLowConfidence.threshold).toBe(0.75);
      expect(noisyLowConfidence.passesThreshold).toBe(false);
    });
  });

  describe('calibrateThresholds', () => {
    it('returns defaults unchanged when no feedback exists', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: { correctness: { threshold: 0.6 } },
      };
      const feedback: FeedbackHistory = { byCategory: {} };

      const result = calibrateThresholds(defaults, feedback);
      expect(result).toBe(defaults); // Reference equality — no changes
    });

    it('raises threshold by 0.1 for categories with >3 false positive reports', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: { correctness: { threshold: 0.6 } },
      };
      const feedback: FeedbackHistory = {
        byCategory: {
          correctness: { falsePositives: 5, helpful: 0 },
        },
      };

      const result = calibrateThresholds(defaults, feedback);
      expect(result.byCategory?.correctness?.threshold).toBe(0.7);
    });

    it('lowers threshold by 0.05 for categories with >3 helpful reports', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: { maintainability: { threshold: 0.7 } },
      };
      const feedback: FeedbackHistory = {
        byCategory: {
          maintainability: { falsePositives: 0, helpful: 5 },
        },
      };

      const result = calibrateThresholds(defaults, feedback);
      expect(result.byCategory?.maintainability?.threshold).toBe(0.65);
    });

    it('applies both FP raise and helpful lower when both thresholds are met', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: { reliability: { threshold: 0.6 } },
      };
      const feedback: FeedbackHistory = {
        byCategory: {
          reliability: { falsePositives: 5, helpful: 5 },
        },
      };

      // +0.1 - 0.05 = net +0.05
      const result = calibrateThresholds(defaults, feedback);
      expect(result.byCategory?.reliability?.threshold).toBe(0.65);
    });

    it('security categories never drop below 0.3 minimum threshold', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: { security: { threshold: 0.35 } },
      };
      const feedback: FeedbackHistory = {
        byCategory: {
          security: { falsePositives: 0, helpful: 10 },
        },
      };

      const result = calibrateThresholds(defaults, feedback);
      // 0.35 - 0.05 = 0.30 — clamped to 0.3 minimum
      expect(result.byCategory?.security?.threshold).toBe(0.3);
    });

    it('clamps all thresholds between 0.1 and 0.95', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: {
          correctness: { threshold: 0.92 },
          maintainability: { threshold: 0.12 },
        },
      };
      const feedback: FeedbackHistory = {
        byCategory: {
          correctness: { falsePositives: 10, helpful: 0 }, // would go to 1.02
          maintainability: { falsePositives: 0, helpful: 10 }, // would go to 0.07
        },
      };

      const result = calibrateThresholds(defaults, feedback);
      expect(result.byCategory?.correctness?.threshold).toBe(0.95);
      expect(result.byCategory?.maintainability?.threshold).toBe(0.1);
    });

    it('does not modify categories without feedback', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: {
          correctness: { threshold: 0.6 },
          security: { threshold: 0.5 },
        },
      };
      const feedback: FeedbackHistory = {
        byCategory: {
          correctness: { falsePositives: 5, helpful: 0 },
          // security has no feedback
        },
      };

      const result = calibrateThresholds(defaults, feedback);
      expect(result.byCategory?.correctness?.threshold).toBe(0.7);
      // Security threshold preserved from defaults
      expect(result.byCategory?.security?.threshold).toBe(0.5);
    });

    it('uses medium severity default (0.6) when no explicit category default is set', () => {
      const defaults: QualityThresholdOverrides = {};
      const feedback: FeedbackHistory = {
        byCategory: {
          correctness: { falsePositives: 5, helpful: 0 },
        },
      };

      const result = calibrateThresholds(defaults, feedback);
      // Base 0.6 (medium default) + 0.1 = 0.7
      expect(result.byCategory?.correctness?.threshold).toBe(0.7);
    });

    it('does not raise threshold when FP count is exactly 3 (trigger is >3)', () => {
      const defaults: QualityThresholdOverrides = {
        byCategory: { correctness: { threshold: 0.6 } },
      };
      const feedback: FeedbackHistory = {
        byCategory: {
          correctness: { falsePositives: 3, helpful: 0 },
        },
      };

      const result = calibrateThresholds(defaults, feedback);
      // No change — 3 is not >3
      expect(result).toBe(defaults);
    });
  });
});
