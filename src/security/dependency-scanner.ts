import type {
  ReviewSeverity,
  DependencyVulnerability,
  AdvisoryCorrelation,
} from '../review/contracts.js';
import { severityRank } from '../review/contracts.js';
import { buildDependencyInventoryFromFiles } from './dependency-inventory.js';
import { normalizeOSVAdvisory, correlatePerPackageAdvisories } from './dependency-advisories.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DependencyEntry {
  readonly name: string;
  readonly version: string;
  readonly ecosystem: 'npm' | 'PyPI' | 'Go' | 'Maven' | 'RubyGems' | 'crates.io';
}

export interface OsvVulnerability {
  readonly id: string;
  readonly summary?: string;
  readonly severity?: readonly { readonly type: string; readonly score: string }[];
  readonly affected?: readonly {
    readonly ranges?: readonly {
      readonly events?: readonly { readonly introduced?: string; readonly fixed?: string }[];
    }[];
  }[];
}

export interface OsvBatchResponse {
  readonly results: readonly { readonly vulns?: readonly OsvVulnerability[] }[];
}

export interface OsvClient {
  queryBatch(
    queries: readonly {
      readonly package: { readonly name: string; readonly ecosystem: string };
      readonly version: string;
    }[],
  ): Promise<OsvBatchResponse>;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type Ecosystem = DependencyEntry['ecosystem'];

interface DependencyFilePattern {
  readonly pattern: string;
  readonly ecosystem: Ecosystem;
}

export const DEPENDENCY_FILE_PATTERNS: readonly DependencyFilePattern[] = [
  { pattern: 'package.json', ecosystem: 'npm' },
  { pattern: 'package-lock.json', ecosystem: 'npm' },
  { pattern: 'yarn.lock', ecosystem: 'npm' },
  { pattern: 'pnpm-lock.yaml', ecosystem: 'npm' },
  { pattern: 'requirements.txt', ecosystem: 'PyPI' },
  { pattern: 'Pipfile.lock', ecosystem: 'PyPI' },
  { pattern: 'poetry.lock', ecosystem: 'PyPI' },
  { pattern: 'go.sum', ecosystem: 'Go' },
  { pattern: 'Gemfile.lock', ecosystem: 'RubyGems' },
  { pattern: 'Cargo.lock', ecosystem: 'crates.io' },
  { pattern: 'pom.xml', ecosystem: 'Maven' },
] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns the matching ecosystem when `filePath` ends with a known dependency file name. */
export function isDependencyFile(filePath: string): Ecosystem | undefined {
  const basename = filePath.split('/').pop() ?? '';
  return DEPENDENCY_FILE_PATTERNS.find((p) => p.pattern === basename)?.ecosystem;
}

/** Map a CVSS numeric score (0-10) to a `ReviewSeverity`. */
export function mapCvssToSeverity(score: number): ReviewSeverity {
  if (score >= 9.0) return 'critical';
  if (score >= 7.0) return 'high';
  if (score >= 4.0) return 'medium';
  if (score >= 0.1) return 'low';
  return 'nit';
}

/** Strip common version prefixes/operators so we get a clean semver-ish string. */
function cleanVersion(raw: string): string {
  return raw.replace(/^[~^>=<!]+/, '').trim();
}

// ---------------------------------------------------------------------------
// Per-ecosystem extractors
// ---------------------------------------------------------------------------

/** Parse `package.json` content and return dependency entries. */
export function extractDependenciesFromPackageJson(content: string): DependencyEntry[] {
  try {
    const json: unknown = JSON.parse(content);
    if (typeof json !== 'object' || json === null) return [];

    const pkg = json as Record<string, unknown>;
    const entries: DependencyEntry[] = [];

    for (const field of ['dependencies', 'devDependencies'] as const) {
      const deps = pkg[field];
      if (typeof deps !== 'object' || deps === null) continue;

      for (const [name, rawVersion] of Object.entries(deps as Record<string, unknown>)) {
        if (typeof rawVersion !== 'string') continue;
        const version = cleanVersion(rawVersion);
        if (version) entries.push({ name, version, ecosystem: 'npm' });
      }
    }

    return entries;
  } catch {
    return [];
  }
}

/** Parse `requirements.txt` content and return dependency entries. */
export function extractDependenciesFromRequirements(content: string): DependencyEntry[] {
  const entries: DependencyEntry[] = [];
  // Matches lines like: flask==2.0.1  or  requests>=2.28.0
  const lineRe = /^([a-zA-Z0-9_.-]+)\s*(?:==|>=|<=|~=|!=|>|<)\s*([^\s,;#]+)/;

  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const match = lineRe.exec(line);
    if (match?.[1] && match[2]) {
      entries.push({
        name: match[1],
        version: cleanVersion(match[2]),
        ecosystem: 'PyPI',
      });
    }
  }

  return entries;
}

// ---------------------------------------------------------------------------
// Internal: extract deps from any supported file
// ---------------------------------------------------------------------------

function extractDependencies(
  fileName: string,
  content: string,
  ecosystem: Ecosystem,
): DependencyEntry[] {
  const basename = fileName.split('/').pop() ?? '';

  switch (basename) {
    case 'package.json':
      return extractDependenciesFromPackageJson(content);
    case 'requirements.txt':
      return extractDependenciesFromRequirements(content);
    default:
      // For lock files and other ecosystems we cannot reliably parse without
      // dedicated parsers.  Return an empty list so callers degrade gracefully.
      void ecosystem; // acknowledge unused param
      return [];
  }
}

// ---------------------------------------------------------------------------
// Internal: resolve the best severity from an OSV vulnerability record
// ---------------------------------------------------------------------------

function resolveSeverity(vuln: OsvVulnerability): ReviewSeverity {
  if (vuln.severity && vuln.severity.length > 0) {
    for (const entry of vuln.severity) {
      if (entry.type === 'CVSS_V3' || entry.type === 'CVSS_V2') {
        const score = parseFloat(entry.score);
        if (!Number.isNaN(score)) return mapCvssToSeverity(score);
      }
    }
  }
  // When no CVSS score is available, default to medium.
  return 'medium';
}

/** Extract the earliest `fixed` version from an OSV vulnerability record. */
function resolveFixedVersion(vuln: OsvVulnerability): string | undefined {
  if (!vuln.affected) return undefined;
  for (const a of vuln.affected) {
    if (!a.ranges) continue;
    for (const r of a.ranges) {
      if (!r.events) continue;
      for (const e of r.events) {
        if (e.fixed) return e.fixed;
      }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/** Extended scan result that includes advisory correlations alongside vulnerabilities. */
export interface DependencyScanResult {
  readonly vulnerabilities: readonly DependencyVulnerability[];
  readonly correlations: readonly AdvisoryCorrelation[];
}

export async function scanDependencies(options: {
  readonly changedFiles: readonly { readonly path: string; readonly content?: string }[];
  readonly client: OsvClient;
}): Promise<DependencyVulnerability[]> {
  const result = await scanDependenciesWithAdvisories(options);
  return result.vulnerabilities as DependencyVulnerability[];
}

export async function scanDependenciesWithAdvisories(options: {
  readonly changedFiles: readonly { readonly path: string; readonly content?: string }[];
  readonly client: OsvClient;
}): Promise<DependencyScanResult> {
  const { changedFiles, client } = options;

  // 1. Collect dependency entries across all changed dependency files.
  const entriesWithFile: { entry: DependencyEntry; file: string }[] =
    buildDependencyInventoryFromFiles(changedFiles).map((entry) => ({
      entry: {
        name: entry.name,
        version: entry.version,
        ecosystem: entry.ecosystem,
      },
      file: entry.sourceFile,
    }));

  for (const file of changedFiles) {
    const ecosystem = isDependencyFile(file.path);
    if (!ecosystem || !file.content) continue;

    if (entriesWithFile.some((item) => item.file === file.path)) continue;

    const deps = extractDependencies(file.path, file.content, ecosystem);
    for (const entry of deps) {
      entriesWithFile.push({ entry, file: file.path });
    }
  }

  if (entriesWithFile.length === 0) return { vulnerabilities: [], correlations: [] };

  // 2. Build the batch query for OSV.
  const queries = entriesWithFile.map(({ entry }) => ({
    package: { name: entry.name, ecosystem: entry.ecosystem },
    version: entry.version,
  }));

  let response: OsvBatchResponse;
  try {
    response = await client.queryBatch(queries);
  } catch {
    // Network or API failures should not crash the review pipeline.
    return { vulnerabilities: [], correlations: [] };
  }

  // 3. Map results back to DependencyVulnerability[] and collect normalized advisories.
  const vulnerabilities: DependencyVulnerability[] = [];

  // Per-package advisory groups for correlation
  const packageAdvisoryGroups: {
    name: string;
    version: string;
    advisories: ReturnType<typeof normalizeOSVAdvisory>[];
  }[] = [];

  for (let i = 0; i < entriesWithFile.length; i++) {
    const item = entriesWithFile[i];
    const result = response.results[i];
    if (!item || !result?.vulns) continue;

    const normalized = result.vulns.map((vuln) => normalizeOSVAdvisory(vuln));

    if (normalized.length > 0) {
      packageAdvisoryGroups.push({
        name: item.entry.name,
        version: item.entry.version,
        advisories: normalized,
      });
    }

    for (const vuln of result.vulns) {
      const fixed = resolveFixedVersion(vuln);
      const severity = resolveSeverity(vuln);

      const record: DependencyVulnerability = {
        packageName: item.entry.name,
        currentVersion: item.entry.version,
        advisoryId: vuln.id,
        severity,
        title: vuln.summary ?? vuln.id,
        ...(fixed !== undefined ? { fixedVersion: fixed } : {}),
        ecosystemFile: item.file,
      };

      vulnerabilities.push(record);
    }
  }

  // 4. Sort by severity (critical first).
  vulnerabilities.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  // 5. Build advisory correlations from normalized advisories.
  const correlations = correlatePerPackageAdvisories(packageAdvisoryGroups);

  return { vulnerabilities, correlations };
}
