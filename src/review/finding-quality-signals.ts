import type { ReviewFinding, ReviewSeverity } from './contracts.js';

export type FindingLanguageBucket = 'typescript' | 'javascript' | 'python' | 'lockfile' | 'unknown';

export type FindingCategoryBucket = 'security' | 'correctness' | 'reliability' | 'maintainability';

export interface QualityThresholdRule {
  readonly threshold: number;
}

export interface QualityThresholdOverrides {
  readonly repo?: QualityThresholdRule;
  readonly byLanguage?: Partial<Record<FindingLanguageBucket, QualityThresholdRule>>;
  readonly byCategory?: Partial<Record<FindingCategoryBucket, QualityThresholdRule>>;
}

export interface DerivedQualitySignals {
  readonly language: FindingLanguageBucket;
  readonly category: FindingCategoryBucket;
  readonly pTruePositive: number;
  readonly pUseful: number;
  readonly threshold: number;
  readonly passesThreshold: boolean;
}

const SEVERITY_THRESHOLDS: Record<ReviewSeverity, number> = {
  critical: 0,
  high: 0.55,
  medium: 0.6,
  low: 0.75,
  nit: 0.95,
};

const DEFAULT_QUALITY_THRESHOLDS: QualityThresholdOverrides = {};

const CONFIDENCE_TRUE_POSITIVE: Record<'low' | 'medium' | 'high', number> = {
  low: 0.29,
  medium: 0.61,
  high: 0.86,
};

const LOCKFILE_NAMES = new Set([
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'composer.lock',
  'gemfile.lock',
  'package-lock.json',
  'pipfile.lock',
  'pnpm-lock.yaml',
  'pnpm-lock.yml',
  'poetry.lock',
  'yarn.lock',
]);

const SECURITY_CUES = [
  'auth',
  'authorization',
  'authentication',
  'credential',
  'csrf',
  'injection',
  'password',
  'secret',
  'sql',
  'token',
  'vulnerability',
  'xss',
];

const RELIABILITY_CUES = [
  'crash',
  'deadlock',
  'fail forever',
  'hang',
  'infinite',
  'leak',
  'race',
  'retry',
  'timeout',
];

const MAINTAINABILITY_CUES = [
  'cleanup',
  'documentation',
  'maintain',
  'maintainability',
  'readability',
  'refactor',
  'rename',
];

function clampProbability(value: number): number {
  return Math.max(0, Math.min(1, Number(value.toFixed(2))));
}

function includesCue(text: string, cues: readonly string[]): boolean {
  return cues.some((cue) => {
    if (cue.includes(' ')) {
      return text.includes(cue);
    }

    const escapedCue = cue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escapedCue}\\b`, 'i').test(text);
  });
}

export function deriveLanguageBucket(path: string): FindingLanguageBucket {
  const normalizedPath = path.trim().toLowerCase();
  const parts = normalizedPath.split('/');
  const fileName = parts[parts.length - 1] ?? normalizedPath;

  if (LOCKFILE_NAMES.has(fileName)) {
    return 'lockfile';
  }

  if (
    normalizedPath.endsWith('.ts') ||
    normalizedPath.endsWith('.tsx') ||
    normalizedPath.endsWith('.mts') ||
    normalizedPath.endsWith('.cts')
  ) {
    return 'typescript';
  }

  if (
    normalizedPath.endsWith('.js') ||
    normalizedPath.endsWith('.jsx') ||
    normalizedPath.endsWith('.mjs') ||
    normalizedPath.endsWith('.cjs')
  ) {
    return 'javascript';
  }

  if (normalizedPath.endsWith('.py')) {
    return 'python';
  }

  return 'unknown';
}

export function deriveCategoryBucket(finding: ReviewFinding): FindingCategoryBucket {
  const text = `${finding.title}\n${finding.body}`.toLowerCase();

  if (finding.cweId || finding.owaspCategory || includesCue(text, SECURITY_CUES)) {
    return 'security';
  }

  if (includesCue(text, RELIABILITY_CUES)) {
    return 'reliability';
  }

  if (includesCue(text, MAINTAINABILITY_CUES)) {
    return 'maintainability';
  }

  return 'correctness';
}

function estimateTruePositive(finding: ReviewFinding): number {
  if (finding.confidence) {
    return CONFIDENCE_TRUE_POSITIVE[finding.confidence];
  }

  return finding.severity === 'critical' || finding.severity === 'high'
    ? CONFIDENCE_TRUE_POSITIVE.medium
    : CONFIDENCE_TRUE_POSITIVE.low;
}

export function lookupQualityThreshold(
  finding: ReviewFinding,
  buckets: {
    readonly language: FindingLanguageBucket;
    readonly category: FindingCategoryBucket;
  },
  overrides: QualityThresholdOverrides = DEFAULT_QUALITY_THRESHOLDS,
): number {
  return (
    overrides.repo?.threshold ??
    overrides.byLanguage?.[buckets.language]?.threshold ??
    overrides.byCategory?.[buckets.category]?.threshold ??
    SEVERITY_THRESHOLDS[finding.severity]
  );
}

export function deriveQualitySignals(
  finding: ReviewFinding,
  overrides: QualityThresholdOverrides = DEFAULT_QUALITY_THRESHOLDS,
): DerivedQualitySignals {
  const language = deriveLanguageBucket(finding.path);
  const category = deriveCategoryBucket(finding);
  const pTruePositive = estimateTruePositive(finding);
  const pUseful = clampProbability(pTruePositive + 0.08);
  const threshold = lookupQualityThreshold(finding, { language, category }, overrides);

  return {
    language,
    category,
    pTruePositive,
    pUseful,
    threshold,
    passesThreshold: pUseful >= threshold,
  };
}

export { DEFAULT_QUALITY_THRESHOLDS, SEVERITY_THRESHOLDS };

// ---------------------------------------------------------------------------
// Feedback-based threshold calibration (Task 10)
// ---------------------------------------------------------------------------

/** Aggregated feedback counts by category for threshold calibration. */
export interface FeedbackCategoryCounts {
  readonly falsePositives: number;
  readonly helpful: number;
}

/** Feedback history aggregated from repository feedback records. */
export interface FeedbackHistory {
  readonly byCategory: Partial<Record<FindingCategoryBucket, FeedbackCategoryCounts>>;
  readonly byLanguage?: Partial<Record<FindingLanguageBucket, FeedbackCategoryCounts>>;
}

/** Minimum threshold for security categories — never suppress too aggressively. */
const SECURITY_MIN_THRESHOLD = 0.3;
/** Global floor — thresholds below this are meaningless. */
const THRESHOLD_FLOOR = 0.1;
/** Global ceiling — thresholds above this suppress almost everything. */
const THRESHOLD_CEILING = 0.95;
/** FP count that triggers a threshold raise. */
const FP_RAISE_TRIGGER = 3;
/** Helpful count that triggers a threshold lower. */
const HELPFUL_LOWER_TRIGGER = 3;
/** How much to raise the threshold per trigger. */
const FP_RAISE_AMOUNT = 0.1;
/** How much to lower the threshold per trigger. */
const HELPFUL_LOWER_AMOUNT = 0.05;

/**
 * Clamp a threshold value between the global floor and ceiling,
 * with an additional minimum for security categories.
 */
function clampThreshold(value: number, isSecurityCategory: boolean): number {
  const floor = isSecurityCategory
    ? Math.max(THRESHOLD_FLOOR, SECURITY_MIN_THRESHOLD)
    : THRESHOLD_FLOOR;
  return Math.max(floor, Math.min(value, THRESHOLD_CEILING));
}

/**
 * Calibrate quality thresholds based on repository feedback history.
 *
 * Rules:
 * - Categories with > 3 FP reports in the feedback window → raise threshold by 0.1
 * - Categories with > 3 helpful reports → lower threshold by 0.05
 * - Security categories always keep a minimum threshold of 0.3
 * - All thresholds clamped between 0.1 and 0.95
 *
 * When no feedback exists, the input defaults are returned unchanged.
 */
export function calibrateThresholds(
  defaults: QualityThresholdOverrides,
  feedback: FeedbackHistory,
): QualityThresholdOverrides {
  const calibratedByCategory: Partial<Record<FindingCategoryBucket, QualityThresholdRule>> = {};
  let hasCalibrations = false;

  const allCategories: FindingCategoryBucket[] = [
    'security',
    'correctness',
    'reliability',
    'maintainability',
  ];

  for (const category of allCategories) {
    const counts = feedback.byCategory[category];
    if (!counts) continue;

    const baseThreshold = defaults.byCategory?.[category]?.threshold ?? SEVERITY_THRESHOLDS.medium;
    let adjusted = baseThreshold;
    const isSecurity = category === 'security';

    if (counts.falsePositives > FP_RAISE_TRIGGER) {
      adjusted += FP_RAISE_AMOUNT;
    }

    if (counts.helpful > HELPFUL_LOWER_TRIGGER) {
      adjusted -= HELPFUL_LOWER_AMOUNT;
    }

    adjusted = clampThreshold(adjusted, isSecurity);

    if (adjusted !== baseThreshold) {
      calibratedByCategory[category] = { threshold: Number(adjusted.toFixed(2)) };
      hasCalibrations = true;
    }
  }

  // Calibrate language buckets if feedback is available
  const calibratedByLanguage: Partial<Record<FindingLanguageBucket, QualityThresholdRule>> = {};
  if (feedback.byLanguage) {
    const allLanguages: FindingLanguageBucket[] = [
      'typescript',
      'javascript',
      'python',
      'lockfile',
      'unknown',
    ];

    for (const lang of allLanguages) {
      const counts = feedback.byLanguage[lang];
      if (!counts) continue;

      const baseThreshold = defaults.byLanguage?.[lang]?.threshold ?? SEVERITY_THRESHOLDS.medium;
      let adjusted = baseThreshold;

      if (counts.falsePositives > FP_RAISE_TRIGGER) {
        adjusted += FP_RAISE_AMOUNT;
      }

      if (counts.helpful > HELPFUL_LOWER_TRIGGER) {
        adjusted -= HELPFUL_LOWER_AMOUNT;
      }

      adjusted = clampThreshold(adjusted, false);

      if (adjusted !== baseThreshold) {
        calibratedByLanguage[lang] = { threshold: Number(adjusted.toFixed(2)) };
        hasCalibrations = true;
      }
    }
  }

  if (!hasCalibrations) {
    return defaults;
  }

  return {
    ...defaults,
    byCategory: {
      ...defaults.byCategory,
      ...calibratedByCategory,
    },
    ...(Object.keys(calibratedByLanguage).length > 0
      ? {
          byLanguage: {
            ...defaults.byLanguage,
            ...calibratedByLanguage,
          },
        }
      : {}),
  };
}
