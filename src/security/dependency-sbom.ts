import type {
  SBOMPackageEntry,
  VEXStatement,
  VEXStatus,
  DependencyVulnerability,
} from '../review/contracts.js';

// ---------------------------------------------------------------------------
// JSON helpers
// ---------------------------------------------------------------------------

function parseJsonSafe(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

// ---------------------------------------------------------------------------
// CycloneDX SBOM parsing
// ---------------------------------------------------------------------------

/**
 * Parse a CycloneDX JSON SBOM and extract package entries.
 *
 * Expects the standard CycloneDX BOM format with a `components` array.
 * Each component should have at minimum a `name` and `version`.
 *
 * Never throws — returns an empty array for any malformed/invalid input.
 */
export function parseCycloneDXSBOM(content: string): SBOMPackageEntry[] {
  const parsed = parseJsonSafe(content);
  if (!isObject(parsed)) return [];

  const components = parsed.components;
  if (!isArray(components)) return [];

  const entries: SBOMPackageEntry[] = [];

  for (const component of components) {
    if (!isObject(component)) continue;

    const name = asString(component.name);
    const version = asString(component.version);
    if (!name || !version) continue;

    const purl = asString(component.purl);
    const supplier = isObject(component.supplier) ? asString(component.supplier.name) : undefined;

    // Extract licenses from CycloneDX license array
    const licenses: string[] = [];
    const rawLicenses = component.licenses;
    if (isArray(rawLicenses)) {
      for (const lic of rawLicenses) {
        if (!isObject(lic)) continue;
        // CycloneDX can have { license: { id: "MIT" } } or { license: { name: "Custom" } }
        const licenseObj = lic.license;
        if (isObject(licenseObj)) {
          const licId = asString(licenseObj.id) ?? asString(licenseObj.name);
          if (licId) licenses.push(licId);
        }
        // Or { expression: "MIT OR Apache-2.0" }
        const expression = asString(lic.expression);
        if (expression) licenses.push(expression);
      }
    }

    entries.push({
      name,
      version,
      ...(purl !== undefined ? { purl } : {}),
      licenses,
      ...(supplier !== undefined ? { supplier } : {}),
    });
  }

  return entries;
}

// ---------------------------------------------------------------------------
// SPDX SBOM parsing
// ---------------------------------------------------------------------------

/**
 * Parse an SPDX JSON SBOM and extract package entries.
 *
 * Expects the SPDX 2.x JSON format with a `packages` array.
 * Each package should have `name`, `versionInfo`, and optionally
 * `externalRefs` (for purl) and `licenseConcluded`.
 *
 * Never throws — returns an empty array for any malformed/invalid input.
 */
export function parseSPDXSBOM(content: string): SBOMPackageEntry[] {
  const parsed = parseJsonSafe(content);
  if (!isObject(parsed)) return [];

  const packages = parsed.packages;
  if (!isArray(packages)) return [];

  const entries: SBOMPackageEntry[] = [];

  for (const pkg of packages) {
    if (!isObject(pkg)) continue;

    const name = asString(pkg.name);
    const version = asString(pkg.versionInfo);
    if (!name || !version) continue;

    // Extract purl from externalRefs
    let purl: string | undefined;
    const externalRefs = pkg.externalRefs;
    if (isArray(externalRefs)) {
      for (const ref of externalRefs) {
        if (!isObject(ref)) continue;
        if (ref.referenceType === 'purl' && typeof ref.referenceLocator === 'string') {
          purl = ref.referenceLocator;
          break;
        }
      }
    }

    // Extract licenses
    const licenses: string[] = [];
    const licenseConcluded = asString(pkg.licenseConcluded);
    if (licenseConcluded && licenseConcluded !== 'NOASSERTION') {
      licenses.push(licenseConcluded);
    }

    // Extract supplier
    const supplier = asString(pkg.supplier);

    entries.push({
      name,
      version,
      ...(purl !== undefined ? { purl } : {}),
      licenses,
      ...(supplier !== undefined ? { supplier } : {}),
    });
  }

  return entries;
}

// ---------------------------------------------------------------------------
// VEX parsing
// ---------------------------------------------------------------------------

const VALID_VEX_STATUSES = new Set<VEXStatus>([
  'not_affected',
  'fixed',
  'under_investigation',
  'affected',
]);

function isValidVEXStatus(value: unknown): value is VEXStatus {
  return typeof value === 'string' && VALID_VEX_STATUSES.has(value as VEXStatus);
}

/**
 * Parse VEX statements from either OpenVEX or CycloneDX VEX JSON.
 *
 * OpenVEX format:
 *   { statements: [{ vulnerability: { name: "CVE-..." }, products: [{ "@id": "pkg:..." }], status: "not_affected", ... }] }
 *
 * CycloneDX VEX format:
 *   { vulnerabilities: [{ id: "CVE-...", analysis: { state: "not_affected", justification: "..." }, affects: [{ ref: "..." }] }] }
 *
 * Never throws — returns an empty array for any malformed/invalid input.
 */
export function parseVEXStatements(content: string): VEXStatement[] {
  const parsed = parseJsonSafe(content);
  if (!isObject(parsed)) return [];

  // Try OpenVEX format first
  if (isArray(parsed.statements)) {
    return parseOpenVEXStatements(parsed.statements);
  }

  // Try CycloneDX VEX format
  if (isArray(parsed.vulnerabilities)) {
    return parseCycloneDXVEXStatements(parsed.vulnerabilities);
  }

  return [];
}

function buildVEXStatement(
  vulnerability: string,
  product: string,
  status: VEXStatus,
  justification: string | undefined,
  actionStatement: string | undefined,
): VEXStatement {
  const base: { vulnerability: string; product: string; status: VEXStatus } = {
    vulnerability,
    product,
    status,
  };
  if (justification !== undefined && actionStatement !== undefined) {
    return { ...base, justification, actionStatement };
  }
  if (justification !== undefined) {
    return { ...base, justification };
  }
  if (actionStatement !== undefined) {
    return { ...base, actionStatement };
  }
  return base;
}

function parseOpenVEXStatements(statements: unknown[]): VEXStatement[] {
  const result: VEXStatement[] = [];

  for (const stmt of statements) {
    if (!isObject(stmt)) continue;

    // Extract vulnerability ID
    let vulnerability: string | undefined;
    const vulnObj = stmt.vulnerability;
    if (isObject(vulnObj)) {
      vulnerability = asString(vulnObj.name) ?? asString(vulnObj['@id']);
    } else if (typeof vulnObj === 'string') {
      vulnerability = vulnObj;
    }
    if (!vulnerability) continue;

    // Extract status
    const status = stmt.status;
    if (!isValidVEXStatus(status)) continue;

    const justification = asString(stmt.justification);
    const actionStatement = asString(stmt.action_statement);

    // Extract products
    const products = stmt.products;
    if (!isArray(products) || products.length === 0) {
      // Statement without products — use empty product identifier
      result.push(buildVEXStatement(vulnerability, '', status, justification, actionStatement));
      continue;
    }

    for (const product of products) {
      let productId = '';
      if (isObject(product)) {
        productId = asString(product['@id']) ?? asString(product.purl) ?? '';
      } else if (typeof product === 'string') {
        productId = product;
      }

      result.push(
        buildVEXStatement(vulnerability, productId, status, justification, actionStatement),
      );
    }
  }

  return result;
}

function parseCycloneDXVEXStatements(vulnerabilities: unknown[]): VEXStatement[] {
  const result: VEXStatement[] = [];

  for (const vuln of vulnerabilities) {
    if (!isObject(vuln)) continue;

    const vulnerability = asString(vuln.id);
    if (!vulnerability) continue;

    const analysis = vuln.analysis;
    if (!isObject(analysis)) continue;

    // CycloneDX uses "state" field with different naming than OpenVEX:
    //   "resolved" → "fixed", "exploitable" → "affected",
    //   "in_triage" → "under_investigation", "not_affected" → "not_affected"
    const rawState = asString(analysis.state);
    const status = mapCycloneDXVEXState(rawState);
    if (!status) continue;

    const justification = asString(analysis.justification);

    // Extract affected products
    const affects = vuln.affects;
    if (!isArray(affects) || affects.length === 0) {
      result.push(buildVEXStatement(vulnerability, '', status, justification, undefined));
      continue;
    }

    for (const affect of affects) {
      let productRef = '';
      if (isObject(affect)) {
        productRef = asString(affect.ref) ?? '';
      } else if (typeof affect === 'string') {
        productRef = affect;
      }

      result.push(buildVEXStatement(vulnerability, productRef, status, justification, undefined));
    }
  }

  return result;
}

function mapCycloneDXVEXState(state: string | undefined): VEXStatus | undefined {
  if (!state) return undefined;
  switch (state) {
    case 'not_affected':
      return 'not_affected';
    case 'resolved':
      return 'fixed';
    case 'in_triage':
      return 'under_investigation';
    case 'exploitable':
      return 'affected';
    // Pass through standard VEX statuses unchanged
    case 'fixed':
      return 'fixed';
    case 'under_investigation':
      return 'under_investigation';
    case 'affected':
      return 'affected';
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// VEX overlay application
// ---------------------------------------------------------------------------

/**
 * Apply VEX statements as overlays to dependency vulnerability findings.
 *
 * Matching: a VEX statement matches a finding when the vulnerability ID
 * matches the advisory ID AND the product string matches the package name
 * (or the product string is empty, meaning it applies to all products).
 *
 * Status effects:
 * - `not_affected` → downgrade severity to 'nit' (informational), add justification to title
 * - `fixed` → mark as resolved by adding fix note to title
 * - `under_investigation` → keep severity but add investigation note
 * - `affected` → no change (confirms the finding)
 *
 * Unmatched findings are returned unchanged.
 */
export function applyVEXOverlay(
  findings: readonly DependencyVulnerability[],
  vex: readonly VEXStatement[],
): DependencyVulnerability[] {
  if (vex.length === 0) return findings as DependencyVulnerability[];

  // Build a lookup: vulnerability ID → list of VEX statements
  const vexIndex = new Map<string, VEXStatement[]>();
  for (const stmt of vex) {
    const key = stmt.vulnerability.toUpperCase();
    if (!vexIndex.has(key)) vexIndex.set(key, []);
    vexIndex.get(key)!.push(stmt);
  }

  return findings.map((finding) => {
    const stmts = vexIndex.get(finding.advisoryId.toUpperCase());
    if (!stmts) return finding;

    // Find the best matching VEX statement for this finding
    const match = stmts.find((s) => {
      if (!s.product) return true; // Empty product matches all
      const normalizedProduct = s.product.toLowerCase();
      const normalizedPkg = finding.packageName.toLowerCase();
      return normalizedProduct.includes(normalizedPkg) || normalizedPkg.includes(normalizedProduct);
    });

    if (!match) return finding;

    switch (match.status) {
      case 'not_affected': {
        const justNote = match.justification
          ? ` (VEX: ${match.justification})`
          : ' (VEX: not affected)';
        return {
          ...finding,
          severity: 'nit' as const,
          title: `${finding.title}${justNote}`,
        };
      }
      case 'fixed': {
        return {
          ...finding,
          title: `${finding.title} (VEX: fixed)`,
        };
      }
      case 'under_investigation': {
        return {
          ...finding,
          title: `${finding.title} (VEX: under investigation)`,
        };
      }
      case 'affected':
        // Confirms the finding — no change
        return finding;
      default:
        return finding;
    }
  });
}

// ---------------------------------------------------------------------------
// SBOM file detection heuristics
// ---------------------------------------------------------------------------

/** Known SBOM file name patterns. */
const SBOM_FILE_PATTERNS = [
  'bom.json',
  'sbom.json',
  'cyclonedx.json',
  'spdx.json',
  'sbom.cdx.json',
  'sbom.spdx.json',
] as const;

/** Known VEX file name patterns. */
const VEX_FILE_PATTERNS = ['vex.json', 'openvex.json', 'vex.cdx.json'] as const;

/** Check if a file path matches a known SBOM document pattern. */
export function isSBOMFile(filePath: string): 'cyclonedx' | 'spdx' | undefined {
  const basename = filePath.split('/').pop()?.toLowerCase() ?? '';

  if (basename === 'cyclonedx.json' || basename === 'sbom.cdx.json' || basename === 'bom.json') {
    return 'cyclonedx';
  }

  if (basename === 'spdx.json' || basename === 'sbom.spdx.json') {
    return 'spdx';
  }

  // Generic sbom.json — try to detect format from content later
  if (basename === 'sbom.json') {
    return 'cyclonedx'; // Default to CycloneDX, parsers will handle mismatch
  }

  return undefined;
}

/** Check if a file path matches a known VEX document pattern. */
export function isVEXFile(filePath: string): boolean {
  const basename = filePath.split('/').pop()?.toLowerCase() ?? '';
  return VEX_FILE_PATTERNS.some((pattern) => basename === pattern);
}

// ---------------------------------------------------------------------------
// Detect SBOM format from content (for generic sbom.json)
// ---------------------------------------------------------------------------

/**
 * Attempt to detect whether a JSON document is CycloneDX or SPDX format.
 * Returns the appropriate parser result.
 */
export function parseSBOMAuto(content: string): SBOMPackageEntry[] {
  const parsed = parseJsonSafe(content);
  if (!isObject(parsed)) return [];

  // CycloneDX markers: bomFormat, specVersion, components
  if (parsed.bomFormat === 'CycloneDX' || isArray(parsed.components)) {
    return parseCycloneDXSBOM(content);
  }

  // SPDX markers: spdxVersion, packages
  if (typeof parsed.spdxVersion === 'string' || isArray(parsed.packages)) {
    return parseSPDXSBOM(content);
  }

  // Try both parsers
  const cdx = parseCycloneDXSBOM(content);
  if (cdx.length > 0) return cdx;

  return parseSPDXSBOM(content);
}
