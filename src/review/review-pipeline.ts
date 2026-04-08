import type {
  ReviewEngine,
  ReviewFinding,
  ReviewResult,
  ReviewSeverity,
  PipelineInput,
  PipelineResult,
  SecretDetectionResult,
  DependencyVulnerability,
} from './contracts.js';
import { severityRank, REVIEW_DEGRADED_SUMMARY } from './contracts.js';
import { applyQualityFilter } from './quality-filter.js';
import { scanDiffForSecrets } from '../security/secret-scanner.js';
import type { OsvClient } from '../security/dependency-scanner.js';
import { scanDependencies } from '../security/dependency-scanner.js';
import { reflectOnFindings, type ReflectionLLMCall } from './reflection.js';
import { formatDiffForLLM } from '../shared/diff-formatter.js';
import { fingerprintFindings } from './finding-fingerprint.js';

// ---------------------------------------------------------------------------
// Pipeline options
// ---------------------------------------------------------------------------

export interface ReviewPipelineOptions {
  readonly reviewEngine: ReviewEngine;
  readonly minSeverity?: ReviewSeverity;
  readonly osvClient?: OsvClient;
  readonly timeoutMs?: number;
  /** If set, enables self-reflection on LLM findings before merge. */
  readonly reflectionLLMCall?: ReflectionLLMCall;
  /** Minimum reflection score (0-10) for a finding to survive.  @default 5 */
  readonly reflectionScoreThreshold?: number;
  /** Hard cap on the number of findings returned after reflection.  @default 7 */
  readonly maxFindings?: number;
  /** Format the diff for LLM consumption before sending to the review engine.  @default true */
  readonly enableContextEnrichment?: boolean;
}

// ---------------------------------------------------------------------------
// Scanner → finding converters
// ---------------------------------------------------------------------------

function secretToFinding(secret: SecretDetectionResult): ReviewFinding {
  return {
    path: secret.path,
    line: secret.line,
    severity: secret.severity,
    title: `Secret detected: ${secret.description}`,
    body: `Detected \`${secret.ruleId}\` — ${secret.description}. Remove or rotate the exposed credential immediately.`,
    confidence: 'high',
  };
}

function depVulnToFinding(vuln: DependencyVulnerability): ReviewFinding {
  const fixInfo = vuln.fixedVersion ? ` Upgrade to \`${vuln.fixedVersion}\` to fix.` : '';
  return {
    path: vuln.ecosystemFile,
    line: 1,
    severity: vuln.severity,
    title: `Vulnerable dependency: ${vuln.packageName}@${vuln.currentVersion}`,
    body: `${vuln.title} (${vuln.advisoryId}).${fixInfo}`,
    confidence: 'high',
  };
}

// ---------------------------------------------------------------------------
// Merge + dedup
// ---------------------------------------------------------------------------

function mergeSecurityScannerFindings(
  reviewResult: ReviewResult,
  secretFindings: SecretDetectionResult[],
  depVulnerabilities: DependencyVulnerability[],
): ReviewResult {
  if (secretFindings.length === 0 && depVulnerabilities.length === 0) {
    return reviewResult;
  }

  const scannerFindings: ReviewFinding[] = [
    ...secretFindings.map(secretToFinding),
    ...depVulnerabilities.map(depVulnToFinding),
  ];

  const scannerKeys = new Set(
    scannerFindings.map((f) => {
      const category = f.title.toLowerCase().includes('secret') ? 'secret' : 'dep';
      return `${f.path}:${f.line}:${category}`;
    }),
  );

  const dedupedLlmFindings = reviewResult.findings.filter((f) => {
    const isSecurityRelated = /secret|credential|password|api.key|token|vulnerability|cve/i.test(
      f.title + ' ' + (f.body ?? ''),
    );
    if (!isSecurityRelated) return true;

    const secretKey = `${f.path}:${f.line}:secret`;
    const depKey = `${f.path}:${f.line}:dep`;
    return !scannerKeys.has(secretKey) && !scannerKeys.has(depKey);
  });

  const merged = [...scannerFindings, ...dedupedLlmFindings].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );

  const warnings = [
    ...(reviewResult.diagnostics?.warnings ?? []),
    ...(secretFindings.length > 0 ? [`Secret scanner: ${secretFindings.length} finding(s)`] : []),
    ...(depVulnerabilities.length > 0
      ? [`Dependency scanner: ${depVulnerabilities.length} vulnerability(ies)`]
      : []),
  ];

  return {
    ...reviewResult,
    findings: merged,
    diagnostics: {
      ...reviewResult.diagnostics,
      ...(warnings.length > 0 ? { warnings } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Timeout helper
// ---------------------------------------------------------------------------

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

// ---------------------------------------------------------------------------
// Main pipeline
// ---------------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 360_000;

export async function runReviewPipeline(
  input: PipelineInput,
  options: ReviewPipelineOptions,
): Promise<PipelineResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const diff = input.rawDiff ?? input.request.diff;

  // --- Context enrichment (format diff for LLM) ---
  const enrichmentEnabled = options.enableContextEnrichment !== false;
  const enrichedRequest = enrichmentEnabled
    ? { ...input.request, diff: formatDiffForLLM(input.request.diff) }
    : input.request;

  // --- Kick off LLM review + scanners in parallel ---

  const llmPromise = withTimeout(
    options.reviewEngine.review(enrichedRequest),
    timeoutMs,
    'LLM review',
  );

  const secretPromise = Promise.resolve().then(() => scanDiffForSecrets(diff));

  const depPromise =
    options.osvClient && input.changedFileContents
      ? withTimeout(
          scanDependencies({
            changedFiles: input.changedFileContents,
            client: options.osvClient,
          }),
          timeoutMs,
          'Dependency scan',
        )
      : Promise.resolve([] as DependencyVulnerability[]);

  const [llmSettled, secretSettled, depSettled] = await Promise.allSettled([
    llmPromise,
    secretPromise,
    depPromise,
  ]);

  // --- Collect scanner results (always best-effort) ---

  const secretFindings: SecretDetectionResult[] =
    secretSettled.status === 'fulfilled' ? secretSettled.value : [];
  const depVulnerabilities: DependencyVulnerability[] =
    depSettled.status === 'fulfilled' ? depSettled.value : [];

  const scannerDiagnostics = {
    secretsFound: secretFindings.length,
    dependencyVulns: depVulnerabilities.length,
  };

  // --- Resolve LLM result (graceful degradation on failure) ---

  let reviewResult: ReviewResult;

  if (llmSettled.status === 'fulfilled') {
    reviewResult = llmSettled.value;
  } else {
    // LLM failed — build a degraded result from scanner findings only
    const degradedFindings: ReviewFinding[] = [
      ...secretFindings.map(secretToFinding),
      ...depVulnerabilities.map(depVulnToFinding),
    ];

    const errorMessage =
      llmSettled.reason instanceof Error ? llmSettled.reason.message : String(llmSettled.reason);

    reviewResult = {
      summary: REVIEW_DEGRADED_SUMMARY,
      findings: degradedFindings.sort(
        (a, b) => severityRank[a.severity] - severityRank[b.severity],
      ),
      outcome: degradedFindings.length > 0 ? 'failure' : 'neutral',
      diagnostics: {
        warnings: [
          `LLM review failed: ${errorMessage}`,
          ...(secretFindings.length > 0
            ? [`Secret scanner: ${secretFindings.length} finding(s)`]
            : []),
          ...(depVulnerabilities.length > 0
            ? [`Dependency scanner: ${depVulnerabilities.length} vulnerability(ies)`]
            : []),
        ],
      },
    };

    // In degraded mode, still apply quality filter then return
    const degradedFilterOpts =
      options.minSeverity !== undefined ? { minSeverity: options.minSeverity } : {};
    const filterResult = applyQualityFilter(reviewResult.findings, degradedFilterOpts);

    const finalFindings = filterResult.findings;
    const fingerprints = fingerprintFindings(finalFindings);
    return {
      result: { ...reviewResult, findings: finalFindings },
      filterBreakdown: {
        ...filterResult.filterBreakdown,
        total: filterResult.filtered,
      },
      scannerDiagnostics,
      ...(fingerprints.size > 0 ? { fingerprints } : {}),
    };
  }

  // --- Merge scanner findings into LLM result (with dedup) ---

  // --- Self-reflection (optional, filters LLM findings before merge) ---
  let reflectedFindings = reviewResult.findings;
  let reflectionDiagnostics: PipelineResult['reflectionDiagnostics'];

  if (options.reflectionLLMCall && reviewResult.findings.length > 0) {
    const reflectionOpts: Parameters<typeof reflectOnFindings>[2] = {
      llmCall: options.reflectionLLMCall,
      ...(options.reflectionScoreThreshold !== undefined && {
        scoreThreshold: options.reflectionScoreThreshold,
      }),
      ...(options.maxFindings !== undefined && { maxFindings: options.maxFindings }),
    };
    const reflectionResult = await reflectOnFindings(reviewResult.findings, diff, reflectionOpts);
    reflectedFindings = reflectionResult.findings;
    reflectionDiagnostics = {
      dropped: reflectionResult.dropped,
      diagnostics: reflectionResult.reflectionDiagnostics,
    };
  }

  const reflectedResult: ReviewResult = {
    ...reviewResult,
    findings: reflectedFindings as readonly ReviewFinding[],
  };

  const mergedResult = mergeSecurityScannerFindings(
    reflectedResult,
    secretFindings,
    depVulnerabilities,
  );

  // --- Apply quality filter ---

  const filterOpts = options.minSeverity !== undefined ? { minSeverity: options.minSeverity } : {};
  const filterResult = applyQualityFilter(mergedResult.findings, filterOpts);

  const finalResult = { ...mergedResult, findings: filterResult.findings };
  const fingerprints = fingerprintFindings(finalResult.findings);
  return {
    result: finalResult,
    filterBreakdown: {
      ...filterResult.filterBreakdown,
      total: filterResult.filtered,
    },
    scannerDiagnostics,
    ...(reflectionDiagnostics !== undefined && { reflectionDiagnostics }),
    ...(fingerprints.size > 0 ? { fingerprints } : {}),
  };
}
