import type {
  ReviewEngine,
  ReviewFinding,
  ReviewResult,
  ReviewSeverity,
  PipelineInput,
  PipelineResult,
  SecretDetectionResult,
  DependencyVulnerability,
  PipelineDiagnostics,
  VerifierOutcomeCounts,
  SuppressionBreakdown,
  PublicationBudget,
  SecurityScanDiagnostics,
  StatefulSecretFinding,
  StatefulDependencyFinding,
  FindingObservation,
  SecurityFindingType,
  SecurityFindingStateRecord,
  SecretVerificationResult,
  SecretFindingState,
  AdvisoryCorrelation,
  FalsePositivePattern,
} from './contracts.js';
import { severityRank, REVIEW_DEGRADED_SUMMARY } from './contracts.js';
import { applyQualityFilter } from './quality-filter.js';
import { scanDiffForSecrets } from '../security/secret-scanner.js';
import type {
  EnhancedSecretScanOptions,
  EnhancedSecretFinding,
} from '../security/secret-scanner.js';
import { scanDiffForSecretsEnhanced } from '../security/secret-scanner.js';
import type { OsvClient, DependencyScanResult } from '../security/dependency-scanner.js';
import { scanDependenciesWithAdvisories } from '../security/dependency-scanner.js';
import { reflectOnFindings, type ReflectionLLMCall } from './reflection.js';
import { formatDiffForLLM } from '../shared/diff-formatter.js';
import { fingerprintFindings } from './finding-fingerprint.js';
import { deduplicateFindings } from './finding-dedupe.js';
import { computeFindingIdentity } from './finding-identity.js';
import {
  applyHistoricalSuppression,
  type HistoricalSuppressionInput,
} from './finding-reconciler.js';
import { computePublicationBudget } from './publication-budget.js';
import { analyzeReachabilityBatch } from '../security/dependency-reachability.js';
import { rerankFindings } from './review-finding-reranker.js';
import type { RerankInput, DetailedSuppression, GovernedMemory } from './contracts.js';
import {
  isSBOMFile,
  isVEXFile,
  parseSBOMAuto,
  parseVEXStatements,
  applyVEXOverlay,
} from '../security/dependency-sbom.js';
import type { VEXStatement } from './contracts.js';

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
  /** Unique identifier for this pipeline run. Used to tag observations. */
  readonly runId?: string;
  /** Optional store for looking up persisted security suppression/baseline states. */
  readonly securityStateStore?: SecurityStateLookup;
  /** Repository identifier for security state lookup (usually `owner/repo`). */
  readonly repoId?: string;
  /** Optional enhanced secret scan options (verifier + triage). */
  readonly secretScanOptions?: EnhancedSecretScanOptions;
  /** Historical suppression input — previous findings, gotchas, and suppression records. */
  readonly historicalSuppression?: HistoricalSuppressionInput;
  /** When true, apply precision mode — keep only strong findings. */
  readonly precisionMode?: boolean;
  /** Known false-positive patterns for novelty gate filtering. */
  readonly falsePositivePatterns?: readonly FalsePositivePattern[];
}

/** Minimal interface for persisted security finding state lookup. */
export interface SecurityStateLookup {
  bulkCheckSecurityStates(
    repoId: string,
    findingType: SecurityFindingType,
    fingerprints: readonly string[],
  ): Map<string, SecurityFindingStateRecord>;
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
    confidence: secret.confidence,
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
// Security finding state helpers (pipeline-internal enrichment)
// ---------------------------------------------------------------------------

function enrichSecretFinding(
  secret: SecretDetectionResult,
  verification?: SecretVerificationResult,
): StatefulSecretFinding {
  let validationState: SecretFindingState['validationState'] = 'unknown';
  if (verification) {
    switch (verification.status) {
      case 'valid':
        validationState = 'validated';
        break;
      case 'invalid':
        validationState = 'invalid';
        break;
      case 'unknown':
      case 'not_supported':
      case 'error':
        validationState = 'unknown';
        break;
    }
  }
  return {
    ...secret,
    state: {
      validationState,
      suppressionState: 'active',
      evidenceState: secret.detectionKind === 'provider' ? 'provider_matched' : 'generic_matched',
    },
  };
}

function enrichDependencyFinding(
  vuln: DependencyVulnerability,
  correlations: readonly AdvisoryCorrelation[],
  reachabilityMap?: ReadonlyMap<string, import('../review/contracts.js').ReachabilityResult>,
  vexStatements?: readonly VEXStatement[],
): StatefulDependencyFinding {
  // Check if any correlation for this package has a withdrawn-only match
  const correlation = correlations.find(
    (c) => c.package === vuln.packageName && c.version === vuln.currentVersion,
  );
  const advisoryState: StatefulDependencyFinding['state']['advisoryState'] = correlation
    ? 'known_vuln'
    : 'unknown';

  // Determine reachability state from the reachability analysis
  let reachabilityState: StatefulDependencyFinding['state']['reachabilityState'] = 'unknown';
  if (reachabilityMap) {
    const reachability = reachabilityMap.get(vuln.packageName);
    if (reachability) {
      if (reachability.reachable === true) reachabilityState = 'reachable';
      else if (reachability.reachable === false) reachabilityState = 'unreachable';
    }
  }

  // Determine VEX state if statements are available
  let vexState: StatefulDependencyFinding['state']['vexState'];
  if (vexStatements && vexStatements.length > 0) {
    const matchingVex = vexStatements.find((s) => {
      if (s.vulnerability.toUpperCase() !== vuln.advisoryId.toUpperCase()) return false;
      if (!s.product) return true;
      const np = s.product.toLowerCase();
      const nf = vuln.packageName.toLowerCase();
      return np.includes(nf) || nf.includes(np);
    });
    if (matchingVex) {
      vexState = matchingVex.status;
    }
  }

  return {
    ...vuln,
    state: {
      advisoryState,
      reachabilityState,
      exploitabilityState: 'unknown',
      ...(vexState !== undefined ? { vexState } : {}),
    },
  };
}

function buildSecurityDiagnostics(
  secrets: readonly StatefulSecretFinding[],
  deps: readonly StatefulDependencyFinding[],
): SecurityScanDiagnostics {
  let validated = 0;
  let suppressed = 0;
  let baselined = 0;
  let unknown = 0;

  for (const s of secrets) {
    switch (s.state.validationState) {
      case 'validated':
        validated++;
        break;
      case 'unknown':
        unknown++;
        break;
      default:
        break;
    }
    if (s.state.suppressionState === 'suppressed') suppressed++;
    if (s.state.suppressionState === 'baselined') baselined++;
  }

  let knownVuln = 0;
  let reachable = 0;
  let fixable = 0;
  let maliciousSuspected = 0;
  let depSuppressed = 0;
  let vexAdjusted = 0;

  for (const d of deps) {
    if (d.state.advisoryState === 'known_vuln') knownVuln++;
    if (d.state.reachabilityState === 'reachable') reachable++;
    if (d.fixedVersion !== undefined) fixable++;
    if (d.state.maliciousPackageState === 'suspected') maliciousSuspected++;
    if (
      'suppressionState' in d.state &&
      (d.state as Record<string, unknown>).suppressionState === 'suppressed'
    )
      depSuppressed++;
    if (d.state.vexState && d.state.vexState !== 'unknown' && d.state.vexState !== 'affected')
      vexAdjusted++;
  }

  return {
    secrets: { validated, suppressed, baselined, unknown },
    dependencies: {
      knownVuln,
      reachable,
      fixable,
      maliciousSuspected,
      suppressed: depSuppressed,
      vexAdjusted,
    },
  };
}

// ---------------------------------------------------------------------------
// Persisted suppression / baseline state application
// ---------------------------------------------------------------------------

/**
 * Build a fingerprint for a secret finding suitable for persisted state lookup.
 * Uses `path:line:ruleId` to match the granularity of the `security_finding_states` table.
 */
function secretFindingFingerprint(s: SecretDetectionResult): string {
  return `${s.path}:${s.line}:${s.ruleId}`;
}

/**
 * Build a fingerprint for a dependency finding.
 * Uses `ecosystemFile:packageName:advisoryId`.
 */
function depFindingFingerprint(d: DependencyVulnerability): string {
  return `${d.ecosystemFile}:${d.packageName}:${d.advisoryId}`;
}

/**
 * Apply persisted suppression/baseline states to enriched security findings.
 * Suppressed findings get `suppressionState: 'suppressed'` and severity downgraded to info-level.
 * Baselined findings get `suppressionState: 'baselined'` but remain visible.
 */
function applyPersistedSecurityStates(
  secrets: StatefulSecretFinding[],
  deps: StatefulDependencyFinding[],
  store: SecurityStateLookup,
  repoId: string,
): {
  secrets: StatefulSecretFinding[];
  deps: StatefulDependencyFinding[];
} {
  // Bulk-check secret states
  if (secrets.length > 0) {
    const secretFingerprints = secrets.map(secretFindingFingerprint);
    const secretStates = store.bulkCheckSecurityStates(repoId, 'secret', secretFingerprints);
    secrets = secrets.map((s) => {
      const fp = secretFindingFingerprint(s);
      const persisted = secretStates.get(fp);
      if (!persisted) return s;
      return {
        ...s,
        state: {
          ...s.state,
          suppressionState: persisted.suppressionState,
        },
      };
    });
  }

  // Bulk-check dependency states
  if (deps.length > 0) {
    const depFingerprints = deps.map(depFindingFingerprint);
    const depStates = store.bulkCheckSecurityStates(repoId, 'dependency', depFingerprints);
    deps = deps.map((d) => {
      const fp = depFindingFingerprint(d);
      const persisted = depStates.get(fp);
      if (!persisted) return d;
      return {
        ...d,
        state: {
          ...d.state,
          suppressionState: persisted.suppressionState as 'active' | 'suppressed' | 'baselined',
        },
      };
    });
  }

  return { secrets, deps };
}

// ---------------------------------------------------------------------------
// Pipeline diagnostics builder
// ---------------------------------------------------------------------------

/**
 * Build {@link FindingObservation} records for each finding in the final list.
 * Uses structured identity when file contents are available, falls back to
 * legacy fingerprints otherwise.
 */
function buildObservations(
  findings: readonly ReviewFinding[],
  fingerprints: ReadonlyMap<number, string>,
  fileContents: ReadonlyMap<string, string> | undefined,
  runId: string,
): FindingObservation[] {
  const now = new Date().toISOString();
  const observations: FindingObservation[] = [];

  for (let i = 0; i < findings.length; i++) {
    const finding = findings[i]!;
    const fp = fingerprints.get(i) ?? '';
    const context = fileContents?.has(finding.path)
      ? { fileContent: fileContents.get(finding.path)! }
      : undefined;
    const identity = computeFindingIdentity(finding, context);

    observations.push({
      fingerprint: fp,
      identity,
      observedAt: now,
      runId,
    });
  }

  return observations;
}

function buildVerifierOutcomeCounts(
  verifierFindings: PipelineResult['verifierFindings'],
): VerifierOutcomeCounts {
  let supported = 0;
  let unsupported = 0;
  let skipped = 0;

  if (verifierFindings) {
    for (const vf of verifierFindings) {
      switch (vf.outcome) {
        case 'supported':
          supported++;
          break;
        case 'unsupported':
          unsupported++;
          break;
        case 'insufficient_evidence':
          skipped++;
          break;
      }
    }
  }

  return { supported, unsupported, skipped, error: 0 };
}

function buildSuppressionBreakdown(
  filterBreakdown: PipelineResult['filterBreakdown'],
  reflectionDiagnostics: PipelineResult['reflectionDiagnostics'],
  dedupCount?: number,
  historicalCount?: number,
  rerankerCount?: number,
): SuppressionBreakdown {
  return {
    blocklist: filterBreakdown?.noise ?? 0,
    qualityFilter: filterBreakdown?.confidence ?? 0,
    actionability_gate: filterBreakdown?.actionability ?? 0,
    evidence_gate: filterBreakdown?.evidence ?? 0,
    reflection: reflectionDiagnostics?.dropped ?? 0,
    dedup: dedupCount ?? 0,
    historical: historicalCount ?? 0,
    reranker: rerankerCount ?? 0,
  };
}

function buildPublicationBudget(
  totalBeforeFilter: number,
  selectedCount: number,
  maxFindings: number,
): PublicationBudget {
  const overflow = Math.max(0, selectedCount - maxFindings);
  return {
    total: totalBeforeFilter,
    selected: Math.min(selectedCount, maxFindings),
    overflow,
  };
}

// ---------------------------------------------------------------------------
// Diff path extraction helper
// ---------------------------------------------------------------------------

/**
 * Extract file paths referenced in a unified diff.
 * Looks for `+++ b/<path>` lines (new file paths in git diffs).
 */
function extractChangedPaths(diff: string): Set<string> {
  const paths = new Set<string>();
  const lines = diff.split('\n');
  for (const line of lines) {
    const match = /^\+\+\+ (?:b\/)?(.+)$/.exec(line);
    if (match && match[1] && match[1] !== '/dev/null') {
      paths.add(match[1]);
    }
  }
  return paths;
}

// ---------------------------------------------------------------------------
// SBOM / VEX detection and parsing
// ---------------------------------------------------------------------------

/**
 * Detect and parse VEX statements from changed files.
 * Returns an empty array if no VEX file is found or parsing fails.
 * Never throws.
 */
function detectAndParseVEX(
  changedFiles: readonly { readonly path: string; readonly content?: string }[] | undefined,
): VEXStatement[] {
  if (!changedFiles) return [];

  for (const file of changedFiles) {
    if (!file.content || !isVEXFile(file.path)) continue;
    const statements = parseVEXStatements(file.content);
    if (statements.length > 0) return statements;
  }

  return [];
}

/**
 * Detect and parse SBOM entries from changed files.
 * Returns an empty array if no SBOM file is found or parsing fails.
 * Never throws.
 */
function detectAndParseSBOM(
  changedFiles: readonly { readonly path: string; readonly content?: string }[] | undefined,
): import('./contracts.js').SBOMPackageEntry[] {
  if (!changedFiles) return [];

  for (const file of changedFiles) {
    if (!file.content || !isSBOMFile(file.path)) continue;
    const entries = parseSBOMAuto(file.content);
    if (entries.length > 0) return entries;
  }

  return [];
}

// ---------------------------------------------------------------------------
// Reranker integration (applies governed memory signals to finding order)
// ---------------------------------------------------------------------------

/**
 * Apply the finding reranker using governed memory signals from the review request.
 * Gracefully degrades to identity (unchanged findings) when no governed memory is available.
 * Suppressed findings are removed from the output and counted separately.
 */
function applyReranker(
  findings: readonly ReviewFinding[],
  request: {
    readonly governedMemoryContext?: import('./contracts.js').GovernedMemoryContext | undefined;
  },
): { rerankedFindings: readonly ReviewFinding[]; rerankerSuppressedCount: number } {
  if (findings.length === 0) {
    return { rerankedFindings: findings, rerankerSuppressedCount: 0 };
  }

  // Extract suppressions and learned guidance from governed memory context
  const governedCtx = request.governedMemoryContext;
  const suppressions: DetailedSuppression[] = governedCtx
    ? governedCtx.activeSuppressions.map((sup) => ({
        ...sup,
        // Map Suppression to DetailedSuppression (fill in optional fields from context)
      }))
    : [];
  const memories: GovernedMemory[] = governedCtx ? governedCtx.learnedGuidance : [];

  // If no governed memory signals exist, skip reranking entirely
  if (suppressions.length === 0 && memories.length === 0) {
    return { rerankedFindings: findings, rerankerSuppressedCount: 0 };
  }

  // Build RerankInput for each finding
  const inputs: RerankInput[] = findings.map((finding) => ({
    finding,
    suppressions,
    memories,
    exemplars: [], // Don't widen store API scope — use empty exemplars
    baseScore: 1.0,
  }));

  const results = rerankFindings(inputs);

  // Separate suppressed from kept, preserving reranker sort order
  const kept: ReviewFinding[] = [];
  let suppressedCount = 0;

  for (const result of results) {
    if (result.suppressed) {
      suppressedCount++;
    } else {
      kept.push(result.finding);
    }
  }

  return { rerankedFindings: kept, rerankerSuppressedCount: suppressedCount };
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

  const secretPromise = options.secretScanOptions
    ? scanDiffForSecretsEnhanced(diff, options.secretScanOptions)
    : Promise.resolve().then(() =>
        scanDiffForSecrets(diff).map((d): EnhancedSecretFinding => ({ detection: d })),
      );

  const depPromise =
    options.osvClient && input.changedFileContents
      ? withTimeout(
          scanDependenciesWithAdvisories({
            changedFiles: input.changedFileContents,
            client: options.osvClient,
          }),
          timeoutMs,
          'Dependency scan',
        )
      : Promise.resolve({ vulnerabilities: [], correlations: [] } as DependencyScanResult);

  const [llmSettled, secretSettled, depSettled] = await Promise.allSettled([
    llmPromise,
    secretPromise,
    depPromise,
  ]);

  // --- Collect scanner results (always best-effort) ---

  const enhancedSecretFindings: EnhancedSecretFinding[] =
    secretSettled.status === 'fulfilled' ? secretSettled.value : [];
  const secretFindings: SecretDetectionResult[] = enhancedSecretFindings.map((e) => e.detection);
  const depScanResult: DependencyScanResult =
    depSettled.status === 'fulfilled'
      ? depSettled.value
      : { vulnerabilities: [], correlations: [] };
  const depVulnerabilities: DependencyVulnerability[] =
    depScanResult.vulnerabilities as DependencyVulnerability[];
  const advisoryCorrelations: AdvisoryCorrelation[] =
    depScanResult.correlations as AdvisoryCorrelation[];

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

    // Build observation records for tracking
    const runId = options.runId ?? '';
    const observations = buildObservations(finalFindings, fingerprints, input.fileContents, runId);

    // Enrich security findings with state (including verification results)
    let statefulSecrets = enhancedSecretFindings.map((e) =>
      enrichSecretFinding(e.detection, e.verification),
    );

    // Run reachability analysis on vulnerable packages
    const depPackageNames = depVulnerabilities.map((v) => v.packageName);
    const changedPaths = [...extractChangedPaths(diff)];
    const reachabilityMap =
      depPackageNames.length > 0
        ? analyzeReachabilityBatch(depPackageNames, {
            changedFiles: changedPaths,
            ...(input.fileContents !== undefined ? { fileContents: input.fileContents } : {}),
          })
        : undefined;

    // Detect and apply VEX overlay (degraded path)
    const degradedVexStatements = detectAndParseVEX(input.changedFileContents);
    const vexAdjustedDeps =
      degradedVexStatements.length > 0
        ? applyVEXOverlay(depVulnerabilities, degradedVexStatements)
        : depVulnerabilities;

    let statefulDeps = vexAdjustedDeps.map((v) =>
      enrichDependencyFinding(v, advisoryCorrelations, reachabilityMap, degradedVexStatements),
    );

    // Apply persisted suppression/baseline states if store is available
    if (options.securityStateStore && options.repoId) {
      const applied = applyPersistedSecurityStates(
        statefulSecrets,
        statefulDeps,
        options.securityStateStore,
        options.repoId,
      );
      statefulSecrets = applied.secrets;
      statefulDeps = applied.deps;
    }

    const securityDiags = buildSecurityDiagnostics(statefulSecrets, statefulDeps);

    const degradedFilterBreakdown = {
      ...filterResult.filterBreakdown,
      total: filterResult.filtered,
    };

    const degradedDiagnostics: PipelineDiagnostics = {
      verifierOutcomes: { supported: 0, unsupported: 0, skipped: 0, error: 1 },
      suppressionBreakdown: buildSuppressionBreakdown(degradedFilterBreakdown, undefined),
      publicationBudget: buildPublicationBudget(
        reviewResult.findings.length,
        finalFindings.length,
        options.maxFindings ?? 7,
      ),
      security: securityDiags,
    };

    return {
      result: { ...reviewResult, findings: finalFindings },
      filterBreakdown: degradedFilterBreakdown,
      scannerDiagnostics,
      diagnostics: degradedDiagnostics,
      securityFindings: {
        secrets: statefulSecrets,
        dependencies: statefulDeps,
      },
      ...(fingerprints.size > 0 ? { fingerprints } : {}),
      ...(observations.length > 0 ? { observations } : {}),
    };
  }

  // --- Merge scanner findings into LLM result (with dedup) ---

  // --- Verifier-backed reflection (optional, filters LLM findings before merge) ---
  let reflectedFindings = reviewResult.findings;
  let reflectionDiagnostics: PipelineResult['reflectionDiagnostics'];
  let verifierFindings: PipelineResult['verifierFindings'];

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
    verifierFindings = reflectionResult.verifierFindings;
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

  const reflectionWarnings =
    reflectionDiagnostics?.diagnostics.filter((message) =>
      message.includes('Returning all findings unchanged.'),
    ) ?? [];

  const mergedResultWithReflectionWarnings: ReviewResult =
    reflectionWarnings.length > 0
      ? {
          ...mergedResult,
          diagnostics: {
            ...mergedResult.diagnostics,
            warnings: [...(mergedResult.diagnostics?.warnings ?? []), ...reflectionWarnings],
          },
        }
      : mergedResult;

  // --- Apply quality filter ---

  // Extract changed file paths from the diff for the evidence gate
  const changedPaths = extractChangedPaths(diff);

  // Build verifier status map for the actionability gate
  const verifierStatuses = new Map<number, 'supported' | 'unsupported' | 'insufficient_evidence'>();
  if (verifierFindings) {
    const mergedFindings = mergedResultWithReflectionWarnings.findings;
    for (const vf of verifierFindings) {
      const idx = mergedFindings.indexOf(vf.finding);
      if (idx >= 0) {
        verifierStatuses.set(idx, vf.outcome);
      }
    }
  }

  const filterOpts = {
    ...(options.minSeverity !== undefined ? { minSeverity: options.minSeverity } : {}),
    changedPaths,
    verifierStatuses,
    // Disable the quality filter's internal cap — let the publication budget handle it
    maxFindings: Infinity,
    ...(options.falsePositivePatterns
      ? { falsePositivePatterns: options.falsePositivePatterns }
      : {}),
    ...(options.precisionMode !== undefined ? { precisionMode: options.precisionMode } : {}),
  };
  const filterResult = applyQualityFilter(mergedResultWithReflectionWarnings.findings, filterOpts);

  // --- Apply semantic root-cause deduplication ---
  const dedupeResult = deduplicateFindings(filterResult.findings);
  const dedupedFindings = dedupeResult.kept;
  const dedupCount = dedupeResult.deduped;

  // --- Apply historical suppression (after dedupe, before publication cap) ---
  let historicallyKeptFindings: readonly ReviewFinding[] = dedupedFindings;
  let historicalCount = 0;
  if (options.historicalSuppression) {
    const histResult = applyHistoricalSuppression(dedupedFindings, options.historicalSuppression);
    historicallyKeptFindings = histResult.kept;
    historicalCount = histResult.suppressed.length;
  }

  // --- Apply reranker (after historical suppression, before publication budget) ---
  const { rerankedFindings, rerankerSuppressedCount } = applyReranker(
    historicallyKeptFindings,
    input.request,
  );

  // --- Apply dynamic publication budget ---
  const severityMix: Record<string, number> = {};
  for (const f of rerankedFindings) {
    severityMix[f.severity] = (severityMix[f.severity] ?? 0) + 1;
  }
  const verifierSupportedCount = verifierFindings
    ? verifierFindings.filter((vf) => vf.outcome === 'supported').length
    : 0;
  const verifierSupportRatio =
    rerankedFindings.length > 0 ? verifierSupportedCount / rerankedFindings.length : 0;

  const budgetPlan = computePublicationBudget(rerankedFindings, {
    clusterCount: dedupeResult.clusters.length,
    severityMix,
    verifierSupport: verifierSupportRatio,
  });

  const budgetedFindings = budgetPlan.selected;
  const finalResult = { ...mergedResultWithReflectionWarnings, findings: budgetedFindings };
  const fingerprints = fingerprintFindings(finalResult.findings);

  // Build observation records for tracking
  const runId = options.runId ?? '';
  const observations = buildObservations(
    finalResult.findings,
    fingerprints,
    input.fileContents,
    runId,
  );

  const finalFilterBreakdown = {
    ...filterResult.filterBreakdown,
    total: filterResult.filtered,
  };

  // Enrich security findings with state (including verification results)
  let statefulSecrets = enhancedSecretFindings.map((e) =>
    enrichSecretFinding(e.detection, e.verification),
  );

  // Run reachability analysis on vulnerable packages (main path)
  const mainDepPackageNames = depVulnerabilities.map((v) => v.packageName);
  const mainChangedPaths = [...changedPaths];
  const mainReachabilityMap =
    mainDepPackageNames.length > 0
      ? analyzeReachabilityBatch(mainDepPackageNames, {
          changedFiles: mainChangedPaths,
          ...(input.fileContents !== undefined ? { fileContents: input.fileContents } : {}),
        })
      : undefined;

  // Detect and apply VEX overlay (main path)
  const mainVexStatements = detectAndParseVEX(input.changedFileContents);
  const mainVexAdjustedDeps =
    mainVexStatements.length > 0
      ? applyVEXOverlay(depVulnerabilities, mainVexStatements)
      : depVulnerabilities;

  let statefulDeps = mainVexAdjustedDeps.map((v) =>
    enrichDependencyFinding(v, advisoryCorrelations, mainReachabilityMap, mainVexStatements),
  );

  // Apply persisted suppression/baseline states if store is available
  if (options.securityStateStore && options.repoId) {
    const applied = applyPersistedSecurityStates(
      statefulSecrets,
      statefulDeps,
      options.securityStateStore,
      options.repoId,
    );
    statefulSecrets = applied.secrets;
    statefulDeps = applied.deps;
  }

  const securityDiags = buildSecurityDiagnostics(statefulSecrets, statefulDeps);

  const pipelineDiagnostics: PipelineDiagnostics = {
    verifierOutcomes: buildVerifierOutcomeCounts(verifierFindings),
    suppressionBreakdown: buildSuppressionBreakdown(
      finalFilterBreakdown,
      reflectionDiagnostics,
      dedupCount,
      historicalCount,
      rerankerSuppressedCount,
    ),
    publicationBudget: {
      total: mergedResultWithReflectionWarnings.findings.length,
      selected: budgetPlan.selected.length,
      overflow: budgetPlan.overflow.length,
    },
    ...(budgetPlan.overflowSummary ? { overflowSummary: budgetPlan.overflowSummary } : {}),
    security: securityDiags,
    ...(filterResult.expandedDiagnostics
      ? { expandedFilter: filterResult.expandedDiagnostics }
      : {}),
  };

  return {
    result: finalResult,
    filterBreakdown: finalFilterBreakdown,
    scannerDiagnostics,
    diagnostics: pipelineDiagnostics,
    securityFindings: {
      secrets: statefulSecrets,
      dependencies: statefulDeps,
    },
    ...(reflectionDiagnostics !== undefined && { reflectionDiagnostics }),
    ...(verifierFindings !== undefined && { verifierFindings }),
    ...(fingerprints.size > 0 ? { fingerprints } : {}),
    ...(observations.length > 0 ? { observations } : {}),
  };
}
