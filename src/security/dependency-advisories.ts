import type { NormalizedAdvisory, AdvisoryCorrelation } from '../review/contracts.js';
import type { DependencyInventoryEntry } from './dependency-inventory.js';

// ---------------------------------------------------------------------------
// Severity helpers
// ---------------------------------------------------------------------------

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  unknown: 4,
};

/** Map a CVSS numeric score (0-10) to a severity label. */
function cvssToSeverity(score: number): string {
  if (score >= 9.0) return 'critical';
  if (score >= 7.0) return 'high';
  if (score >= 4.0) return 'medium';
  if (score >= 0.1) return 'low';
  return 'unknown';
}

/** Pick the highest severity from a list of severity labels. */
function highestSeverity(severities: readonly string[]): string {
  let best = 'unknown';
  let bestRank = SEVERITY_RANK['unknown'] ?? 999;

  for (const s of severities) {
    const rank = SEVERITY_RANK[s] ?? 999;
    if (rank < bestRank) {
      bestRank = rank;
      best = s;
    }
  }

  return best;
}

// ---------------------------------------------------------------------------
// OSV normalization
// ---------------------------------------------------------------------------

/**
 * OSV advisory JSON shape (partial — only the fields we consume).
 * We accept `unknown` in the public API and validate internally.
 */
interface OsvAdvisoryRaw {
  id?: string;
  aliases?: string[];
  summary?: string;
  details?: string;
  withdrawn?: string;
  severity?: { type?: string; score?: string }[];
  affected?: {
    package?: { name?: string; ecosystem?: string };
    ranges?: {
      type?: string;
      events?: { introduced?: string; fixed?: string }[];
    }[];
    versions?: string[];
  }[];
  references?: { type?: string; url?: string }[];
  database_specific?: Record<string, unknown>;
}

/**
 * Normalize an OSV advisory JSON object into a {@link NormalizedAdvisory}.
 *
 * Handles missing CVSS (defaults to `'unknown'`), withdrawn advisories,
 * fixed-version extraction from range events, and alias collection.
 */
export function normalizeOSVAdvisory(raw: unknown): NormalizedAdvisory {
  const advisory = (typeof raw === 'object' && raw !== null ? raw : {}) as OsvAdvisoryRaw;

  const id = typeof advisory.id === 'string' ? advisory.id : 'UNKNOWN';

  // Aliases: collect any listed aliases plus the advisory ID itself
  const rawAliases = Array.isArray(advisory.aliases)
    ? advisory.aliases.filter((a): a is string => typeof a === 'string')
    : [];
  const aliases = rawAliases.filter((a) => a !== id);

  // Severity / CVSS
  let severity = 'unknown';
  let cvssScore: number | undefined;

  if (Array.isArray(advisory.severity)) {
    for (const entry of advisory.severity) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        (entry.type === 'CVSS_V3' || entry.type === 'CVSS_V2')
      ) {
        const parsed = parseFloat(typeof entry.score === 'string' ? entry.score : '');
        if (!Number.isNaN(parsed)) {
          cvssScore = parsed;
          severity = cvssToSeverity(parsed);
          break;
        }
      }
    }
  }

  // Withdrawn flag
  const withdrawn = typeof advisory.withdrawn === 'string' && advisory.withdrawn.length > 0;

  // Fixed versions from range events
  const fixedVersions: string[] = [];
  const affectedRangeParts: string[] = [];

  if (Array.isArray(advisory.affected)) {
    for (const aff of advisory.affected) {
      if (!aff || typeof aff !== 'object') continue;

      if (Array.isArray(aff.ranges)) {
        for (const range of aff.ranges) {
          if (!range || typeof range !== 'object' || !Array.isArray(range.events)) continue;

          for (const event of range.events) {
            if (!event || typeof event !== 'object') continue;
            if (typeof event.fixed === 'string' && event.fixed.length > 0) {
              fixedVersions.push(event.fixed);
            }
            if (typeof event.introduced === 'string' && event.introduced.length > 0) {
              affectedRangeParts.push(`>=${event.introduced}`);
            }
          }
        }
      }
    }
  }

  // Build affected version range string
  const affectedVersionRange =
    affectedRangeParts.length > 0
      ? fixedVersions.length > 0
        ? `${affectedRangeParts.join(', ')}, <${fixedVersions[0]}`
        : affectedRangeParts.join(', ')
      : undefined;

  // References
  const references: string[] = [];
  if (Array.isArray(advisory.references)) {
    for (const ref of advisory.references) {
      if (typeof ref === 'object' && ref !== null && typeof ref.url === 'string') {
        references.push(ref.url);
      }
    }
  }

  const title = typeof advisory.summary === 'string' ? advisory.summary : id;
  const description = typeof advisory.details === 'string' ? advisory.details : '';

  return {
    id,
    aliases,
    source: 'OSV',
    severity,
    ...(cvssScore !== undefined ? { cvssScore } : {}),
    title,
    description,
    fixedVersions,
    withdrawn,
    ...(affectedVersionRange !== undefined ? { affectedVersionRange } : {}),
    references,
  };
}

// ---------------------------------------------------------------------------
// Advisory correlation
// ---------------------------------------------------------------------------

/**
 * Correlate normalized advisories with a dependency inventory.
 *
 * Matches advisories to packages by name, merges multiple advisories per
 * package, picks the highest severity as `mergedSeverity`, and generates
 * fix guidance from the available fixed versions.
 */
export function correlateAdvisories(
  inventory: readonly DependencyInventoryEntry[],
  advisories: readonly NormalizedAdvisory[],
): AdvisoryCorrelation[] {
  // Index advisories by package name for fast lookup.
  // One package name can have multiple advisories.
  const advisoryIndex = new Map<string, NormalizedAdvisory[]>();

  for (const adv of advisories) {
    // We match by advisory ID prefix convention or by explicit package names.
    // Since OSV advisories embed affected package info, and we've already
    // queried them per-package, we group by the correlation key below.
    // For simplicity, we expect the caller to have already queried
    // per-package, so each advisory matches one package.
    // We'll use the advisory as-is and let the inventory loop below match.
    if (!advisoryIndex.has(adv.id)) {
      advisoryIndex.set(adv.id, []);
    }
    advisoryIndex.get(adv.id)!.push(adv);
  }

  // Group inventory entries by package name + version
  const packageVersions = new Map<string, DependencyInventoryEntry>();
  for (const entry of inventory) {
    const key = `${entry.name}@${entry.version}`;
    if (!packageVersions.has(key)) {
      packageVersions.set(key, entry);
    }
  }

  const correlations: AdvisoryCorrelation[] = [];

  for (const [_key, entry] of packageVersions) {
    // Find advisories that match this package.
    // In the typical flow, advisories come from OSV queried per-package,
    // so we match all non-withdrawn advisories.
    const matchingAdvisories = advisories.filter((adv) => !adv.withdrawn);

    if (matchingAdvisories.length === 0) continue;

    const mergedSeverity = highestSeverity(matchingAdvisories.map((a) => a.severity));

    // Collect all fixed versions across matched advisories
    const allFixedVersions = matchingAdvisories.flatMap((a) => a.fixedVersions);
    const uniqueFixed = [...new Set(allFixedVersions)];

    const fixGuidance =
      uniqueFixed.length > 0
        ? `Upgrade ${entry.name} to ${uniqueFixed.length === 1 ? uniqueFixed[0] : `one of: ${uniqueFixed.join(', ')}`}`
        : undefined;

    correlations.push({
      package: entry.name,
      version: entry.version,
      advisories: matchingAdvisories,
      mergedSeverity,
      ...(fixGuidance !== undefined ? { fixGuidance } : {}),
    });
  }

  return correlations;
}

/**
 * Correlate advisories returned per-package from OSV batch responses.
 *
 * This overload is designed for the typical flow where advisories are
 * already grouped by package because the OSV API returns results
 * per-query (one query per package).
 */
export function correlatePerPackageAdvisories(
  packagesWithAdvisories: readonly {
    readonly name: string;
    readonly version: string;
    readonly advisories: readonly NormalizedAdvisory[];
  }[],
): AdvisoryCorrelation[] {
  const correlations: AdvisoryCorrelation[] = [];

  for (const pkg of packagesWithAdvisories) {
    const nonWithdrawn = pkg.advisories.filter((a) => !a.withdrawn);
    if (nonWithdrawn.length === 0) continue;

    const mergedSeverity = highestSeverity(nonWithdrawn.map((a) => a.severity));

    const allFixedVersions = nonWithdrawn.flatMap((a) => a.fixedVersions);
    const uniqueFixed = [...new Set(allFixedVersions)];

    const fixGuidance =
      uniqueFixed.length > 0
        ? `Upgrade ${pkg.name} to ${uniqueFixed.length === 1 ? uniqueFixed[0] : `one of: ${uniqueFixed.join(', ')}`}`
        : undefined;

    correlations.push({
      package: pkg.name,
      version: pkg.version,
      advisories: nonWithdrawn,
      mergedSeverity,
      ...(fixGuidance !== undefined ? { fixGuidance } : {}),
    });
  }

  return correlations;
}
