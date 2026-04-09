import type { MaliciousPackageIndicator } from '../review/contracts.js';

// ---------------------------------------------------------------------------
// Popular package list for typosquatting detection
// ---------------------------------------------------------------------------

/**
 * Small list of popular npm packages to check for typosquatting.
 * This is intentionally minimal — just the highest-risk targets.
 */
const POPULAR_PACKAGES: readonly string[] = [
  'express',
  'lodash',
  'react',
  'react-dom',
  'axios',
  'moment',
  'webpack',
  'babel',
  'typescript',
  'eslint',
  'prettier',
  'jest',
  'mocha',
  'chalk',
  'commander',
  'inquirer',
  'yargs',
  'debug',
  'dotenv',
  'cors',
  'uuid',
  'underscore',
  'request',
  'bluebird',
  'rxjs',
  'socket.io',
  'mongoose',
  'sequelize',
  'knex',
  'pg',
  'mysql',
  'redis',
  'next',
  'nuxt',
  'vue',
  'angular',
  'svelte',
  'vite',
  'esbuild',
  'rollup',
  'parcel',
  'nodemon',
  'pm2',
  'passport',
  'jsonwebtoken',
  'bcrypt',
  'helmet',
  'crypto-js',
];

// ---------------------------------------------------------------------------
// Levenshtein distance
// ---------------------------------------------------------------------------

/**
 * Compute the Levenshtein edit distance between two strings.
 * Used for typosquatting detection.
 */
function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const matrix: number[][] = [];

  for (let i = 0; i <= a.length; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= b.length; j++) {
    matrix[0]![j] = j;
  }

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i]![j] = Math.min(
        matrix[i - 1]![j]! + 1, // deletion
        matrix[i]![j - 1]! + 1, // insertion
        matrix[i - 1]![j - 1]! + cost, // substitution
      );
    }
  }

  return matrix[a.length]![b.length]!;
}

// ---------------------------------------------------------------------------
// Install script detection
// ---------------------------------------------------------------------------

interface PackageJsonShape {
  readonly scripts?: Record<string, string>;
  readonly version?: string;
}

function hasInstallScripts(packageJson: PackageJsonShape | undefined): boolean {
  if (!packageJson?.scripts) return false;
  const risky = ['preinstall', 'postinstall', 'install', 'preuninstall', 'postuninstall'];
  return risky.some((script) => typeof packageJson.scripts?.[script] === 'string');
}

function isZeroVersion(version: string | undefined): boolean {
  if (!version) return false;
  return /^0\./.test(version);
}

// ---------------------------------------------------------------------------
// Malicious package scanner
// ---------------------------------------------------------------------------

/**
 * Scan a package for malicious indicators using deterministic, local-only heuristics.
 *
 * Checks:
 * - Typosquatting: Levenshtein distance < 2 from popular packages
 * - Install scripts: presence of preinstall/postinstall scripts
 * - New package: flag newly introduced packages
 * - Zero-version with install scripts: flag 0.x.x versions with install scripts
 *
 * All analysis is deterministic and makes no network calls.
 */
export function scanForMaliciousIndicators(
  pkg: string,
  context: {
    readonly isNewDependency: boolean;
    readonly packageJson?: PackageJsonShape;
    readonly lockfileEntry?: { readonly version?: string };
  },
): MaliciousPackageIndicator {
  const indicators: string[] = [];
  let maxRisk: 'high' | 'medium' | 'low' = 'low';

  // 1. Typosquatting detection
  const normalizedPkg = pkg.replace(/^@[^/]+\//, ''); // Strip scope for comparison
  for (const popular of POPULAR_PACKAGES) {
    if (normalizedPkg === popular) continue; // Exact match is fine
    const distance = levenshteinDistance(normalizedPkg, popular);
    if (distance > 0 && distance < 2) {
      indicators.push(`Typosquatting risk: "${pkg}" is 1 edit from popular package "${popular}"`);
      maxRisk = 'high';
      break;
    }
  }

  // 2. Install scripts check
  if (hasInstallScripts(context.packageJson)) {
    indicators.push('Package has install scripts (preinstall/postinstall)');
    if (maxRisk !== 'high') maxRisk = 'medium';
  }

  // 3. New package flag
  if (context.isNewDependency) {
    indicators.push('Newly introduced dependency');
    if (maxRisk === 'low') maxRisk = 'low'; // New alone is low risk
  }

  // 4. Zero-version with install scripts
  const version = context.lockfileEntry?.version ?? context.packageJson?.version;
  if (isZeroVersion(version) && hasInstallScripts(context.packageJson)) {
    indicators.push(`Zero-version (${version}) package with install scripts`);
    maxRisk = 'high';
  }

  // If the package is new AND has install scripts, bump to high
  if (context.isNewDependency && hasInstallScripts(context.packageJson)) {
    if (!indicators.some((i) => i.includes('Zero-version'))) {
      maxRisk = 'high';
    }
  }

  return {
    package: pkg,
    indicators,
    riskLevel: maxRisk,
    isNew: context.isNewDependency,
  };
}

/**
 * Batch-scan packages for malicious indicators.
 */
export function scanPackagesForMaliciousIndicators(
  packages: readonly {
    readonly name: string;
    readonly isNewDependency: boolean;
    readonly packageJson?: PackageJsonShape;
    readonly lockfileEntry?: { readonly version?: string };
  }[],
): MaliciousPackageIndicator[] {
  return packages
    .map((pkg) =>
      scanForMaliciousIndicators(pkg.name, {
        isNewDependency: pkg.isNewDependency,
        ...(pkg.packageJson !== undefined ? { packageJson: pkg.packageJson } : {}),
        ...(pkg.lockfileEntry !== undefined ? { lockfileEntry: pkg.lockfileEntry } : {}),
      }),
    )
    .filter((result) => result.indicators.length > 0);
}
