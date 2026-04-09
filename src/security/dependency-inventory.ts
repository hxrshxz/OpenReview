import { isDependencyFile, type DependencyEntry } from './dependency-scanner.js';

export type DependencyInventoryEcosystem = DependencyEntry['ecosystem'];

export type DependencyKind = 'direct' | 'transitive';

export type DependencyPackageManager =
  | 'npm'
  | 'pnpm'
  | 'yarn'
  | 'pip'
  | 'pipenv'
  | 'poetry'
  | 'cargo'
  | 'go'
  | 'bundler'
  | 'maven';

export type VersionProvenance = 'manifest' | 'lockfile';

export interface DependencyInventoryEntry extends DependencyEntry {
  readonly sourceFile: string;
  readonly packageManager: DependencyPackageManager;
  readonly dependencyKind: DependencyKind;
  readonly versionProvenance: VersionProvenance;
}

function cleanVersion(raw: string): string {
  return raw.replace(/^[~^>=<!]+/, '').trim();
}

function toInventoryEntry(input: {
  name: string;
  version: string;
  ecosystem: DependencyInventoryEcosystem;
  sourceFile: string;
  packageManager: DependencyPackageManager;
  dependencyKind: DependencyKind;
  versionProvenance: VersionProvenance;
}): DependencyInventoryEntry | undefined {
  const version = cleanVersion(input.version);
  if (!input.name || !version) return undefined;

  return {
    name: input.name,
    version,
    ecosystem: input.ecosystem,
    sourceFile: input.sourceFile,
    packageManager: input.packageManager,
    dependencyKind: input.dependencyKind,
    versionProvenance: input.versionProvenance,
  };
}

function dedupeInventory(entries: readonly DependencyInventoryEntry[]): DependencyInventoryEntry[] {
  const seen = new Map<string, DependencyInventoryEntry>();

  for (const entry of entries) {
    const key = [
      entry.sourceFile,
      entry.packageManager,
      entry.name,
      entry.version,
      entry.dependencyKind,
    ].join(':');

    if (!seen.has(key)) seen.set(key, entry);
  }

  return [...seen.values()];
}

function parseJsonObject(content: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(content);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function parsePackageJson(filePath: string, content: string): DependencyInventoryEntry[] {
  const pkg = parseJsonObject(content);
  if (!pkg) return [];

  const entries: DependencyInventoryEntry[] = [];

  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies'] as const) {
    const deps = pkg[field];
    if (typeof deps !== 'object' || deps === null) continue;

    for (const [name, rawVersion] of Object.entries(deps as Record<string, unknown>)) {
      if (typeof rawVersion !== 'string') continue;
      const entry = toInventoryEntry({
        name,
        version: rawVersion,
        ecosystem: 'npm',
        sourceFile: filePath,
        packageManager: 'npm',
        dependencyKind: 'direct',
        versionProvenance: 'manifest',
      });
      if (entry) entries.push(entry);
    }
  }

  return dedupeInventory(entries);
}

function parsePackageLock(filePath: string, content: string): DependencyInventoryEntry[] {
  const lock = parseJsonObject(content);
  if (!lock) return [];

  const packages = lock.packages;
  if (typeof packages !== 'object' || packages === null) {
    const legacyDependencies = lock.dependencies;
    if (typeof legacyDependencies !== 'object' || legacyDependencies === null) return [];

    const entries: DependencyInventoryEntry[] = [];
    const walkLegacyDependencies = (
      dependencies: Record<string, unknown>,
      dependencyKind: DependencyKind,
    ) => {
      for (const [name, value] of Object.entries(dependencies)) {
        if (typeof value !== 'object' || value === null) continue;
        const version = (value as Record<string, unknown>).version;
        if (typeof version !== 'string') continue;

        const entry = toInventoryEntry({
          name,
          version,
          ecosystem: 'npm',
          sourceFile: filePath,
          packageManager: 'npm',
          dependencyKind,
          versionProvenance: 'lockfile',
        });
        if (entry) entries.push(entry);

        const nestedDependencies = (value as Record<string, unknown>).dependencies;
        if (typeof nestedDependencies === 'object' && nestedDependencies !== null) {
          walkLegacyDependencies(nestedDependencies as Record<string, unknown>, 'transitive');
        }
      }
    };

    walkLegacyDependencies(legacyDependencies as Record<string, unknown>, 'direct');
    return dedupeInventory(entries);
  }

  const rootPackage = (packages as Record<string, unknown>)[''];
  const directPackagePaths = new Set<string>();
  if (typeof rootPackage === 'object' && rootPackage !== null) {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies'] as const) {
      const dependencies = (rootPackage as Record<string, unknown>)[field];
      if (typeof dependencies === 'object' && dependencies !== null) {
        for (const name of Object.keys(dependencies as Record<string, unknown>)) {
          directPackagePaths.add(`node_modules/${name}`);
        }
      }
    }
  }

  const entries: DependencyInventoryEntry[] = [];
  for (const [packagePath, value] of Object.entries(packages as Record<string, unknown>)) {
    if (!packagePath || packagePath === '' || typeof value !== 'object' || value === null) continue;
    const version = (value as Record<string, unknown>).version;
    if (typeof version !== 'string') continue;

    const pathParts = packagePath.split('node_modules/');
    const name = pathParts[pathParts.length - 1] ?? '';
    if (!name) continue;

    const entry = toInventoryEntry({
      name,
      version,
      ecosystem: 'npm',
      sourceFile: filePath,
      packageManager: 'npm',
      dependencyKind: directPackagePaths.has(packagePath) ? 'direct' : 'transitive',
      versionProvenance: 'lockfile',
    });
    if (entry) entries.push(entry);
  }

  return dedupeInventory(entries);
}

function parsePnpmLock(filePath: string, content: string): DependencyInventoryEntry[] {
  const directNames = new Set<string>();
  const entries: DependencyInventoryEntry[] = [];

  let inImporterDependencies = false;
  let inPackages = false;

  const normalizePnpmKey = (rawKey: string): string =>
    rawKey
      .replace(/^\/+/, '')
      .replace(/^['"]|['"]$/g, '')
      .trim();

  const parsePnpmPackageKey = (rawKey: string): { name: string; version: string } | undefined => {
    const normalizedKey = normalizePnpmKey(rawKey);
    if (!normalizedKey) return undefined;

    const baseKey = normalizedKey.split('(')[0]?.trim() ?? '';
    if (!baseKey) return undefined;

    const versionSeparator = baseKey.lastIndexOf('@');
    if (versionSeparator <= 0 || versionSeparator === baseKey.length - 1) return undefined;

    const version = baseKey.slice(versionSeparator + 1).trim();
    if (!version) return undefined;

    return {
      name: baseKey.slice(0, versionSeparator),
      version,
    };
  };

  for (const rawLine of content.split('\n')) {
    const line = rawLine.replace(/\r$/, '');

    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      inImporterDependencies = false;
      continue;
    }

    if (/^importers:\s*$/.test(line)) {
      inPackages = false;
      continue;
    }

    if (/^\s{4}(?:dependencies|devDependencies|optionalDependencies):\s*$/.test(line)) {
      inImporterDependencies = true;
      continue;
    }

    if (inImporterDependencies) {
      const directMatch = /^\s{6}([^:\s][^:]*):\s*$/.exec(line);
      if (directMatch?.[1]) {
        directNames.add(normalizePnpmKey(directMatch[1]));
        continue;
      }

      if (/^\s{0,4}\S/.test(line)) {
        inImporterDependencies = false;
      }
    }

    if (!inPackages) continue;

    const packageMatch = /^\s{2}([^:]+):\s*$/.exec(line);
    const normalizedPackage = packageMatch?.[1] ? parsePnpmPackageKey(packageMatch[1]) : undefined;
    if (!normalizedPackage) continue;

    const entry = toInventoryEntry({
      name: normalizedPackage.name,
      version: normalizedPackage.version,
      ecosystem: 'npm',
      sourceFile: filePath,
      packageManager: 'pnpm',
      dependencyKind: directNames.has(normalizedPackage.name) ? 'direct' : 'transitive',
      versionProvenance: 'lockfile',
    });
    if (entry) entries.push(entry);
  }

  return dedupeInventory(entries);
}

function parseYarnLock(filePath: string, content: string): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];
  let currentName: string | undefined;

  for (const rawLine of content.split('\n')) {
    const line = rawLine.replace(/\r$/, '');

    const headerMatch = /^((?:"[^"]+"|[^,:])+):\s*$/.exec(line.trim());
    if (headerMatch?.[1]) {
      const selector = headerMatch[1].split(',')[0]?.trim() ?? '';
      currentName = selector.replace(/^"|"$/g, '').replace(/@[^@]+$/, '');
      continue;
    }

    const versionMatch = /^\s{2}version\s+"([^"]+)"\s*$/.exec(line);
    if (currentName && versionMatch?.[1]) {
      const entry = toInventoryEntry({
        name: currentName,
        version: versionMatch[1],
        ecosystem: 'npm',
        sourceFile: filePath,
        packageManager: 'yarn',
        dependencyKind: 'transitive',
        versionProvenance: 'lockfile',
      });
      if (entry) entries.push(entry);
    }
  }

  return dedupeInventory(entries);
}

function parseRequirementsTxt(filePath: string, content: string): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];
  const lineRe = /^([a-zA-Z0-9_.-]+)\s*(?:==|>=|<=|~=|!=|>|<)\s*([^\s,;#]+)/;

  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const match = lineRe.exec(line);
    if (!match?.[1] || !match[2]) continue;

    const entry = toInventoryEntry({
      name: match[1],
      version: match[2],
      ecosystem: 'PyPI',
      sourceFile: filePath,
      packageManager: 'pip',
      dependencyKind: 'direct',
      versionProvenance: 'manifest',
    });
    if (entry) entries.push(entry);
  }

  return dedupeInventory(entries);
}

function parsePipfileLock(filePath: string, content: string): DependencyInventoryEntry[] {
  const lock = parseJsonObject(content);
  if (!lock) return [];

  const entries: DependencyInventoryEntry[] = [];

  for (const sectionName of ['default', 'develop'] as const) {
    const section = lock[sectionName];
    if (typeof section !== 'object' || section === null) continue;

    for (const [name, value] of Object.entries(section as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue;
      const version = (value as Record<string, unknown>).version;
      if (typeof version !== 'string') continue;

      const entry = toInventoryEntry({
        name,
        version,
        ecosystem: 'PyPI',
        sourceFile: filePath,
        packageManager: 'pipenv',
        dependencyKind: 'transitive',
        versionProvenance: 'lockfile',
      });
      if (entry) entries.push(entry);
    }
  }

  return dedupeInventory(entries);
}

function parsePoetryLock(filePath: string, content: string): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];
  let currentName: string | undefined;
  let currentVersion: string | undefined;
  let currentCategory: string | undefined;

  const flush = () => {
    if (!currentName || !currentVersion) return;
    const entry = toInventoryEntry({
      name: currentName,
      version: currentVersion,
      ecosystem: 'PyPI',
      sourceFile: filePath,
      packageManager: 'poetry',
      dependencyKind: 'transitive',
      versionProvenance: 'lockfile',
    });
    if (entry) entries.push(entry);
  };

  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (line === '[[package]]') {
      flush();
      currentName = undefined;
      currentVersion = undefined;
      currentCategory = undefined;
      continue;
    }

    const nameMatch = /^name\s*=\s*"([^"]+)"$/.exec(line);
    if (nameMatch?.[1]) {
      currentName = nameMatch[1];
      continue;
    }

    const versionMatch = /^version\s*=\s*"([^"]+)"$/.exec(line);
    if (versionMatch?.[1]) {
      currentVersion = versionMatch[1];
      continue;
    }

    const categoryMatch = /^category\s*=\s*"([^"]+)"$/.exec(line);
    if (categoryMatch?.[1]) currentCategory = categoryMatch[1];
  }

  flush();
  return dedupeInventory(entries);
}

function parseCargoLock(filePath: string, content: string): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];
  let currentName: string | undefined;
  let currentVersion: string | undefined;

  const flush = () => {
    if (!currentName || !currentVersion) return;
    const entry = toInventoryEntry({
      name: currentName,
      version: currentVersion,
      ecosystem: 'crates.io',
      sourceFile: filePath,
      packageManager: 'cargo',
      dependencyKind: 'transitive',
      versionProvenance: 'lockfile',
    });
    if (entry) entries.push(entry);
  };

  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (line === '[[package]]') {
      flush();
      currentName = undefined;
      currentVersion = undefined;
      continue;
    }

    const nameMatch = /^name\s*=\s*"([^"]+)"$/.exec(line);
    if (nameMatch?.[1]) {
      currentName = nameMatch[1];
      continue;
    }

    const versionMatch = /^version\s*=\s*"([^"]+)"$/.exec(line);
    if (versionMatch?.[1]) currentVersion = versionMatch[1];
  }

  flush();
  return dedupeInventory(entries);
}

function parseGoSum(filePath: string, content: string): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];

  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\S+)\s+v([^\s]+)\s+h1:/.exec(line);
    if (!match?.[1] || !match[2] || match[1].endsWith('/go.mod')) continue;

    const entry = toInventoryEntry({
      name: match[1],
      version: match[2],
      ecosystem: 'Go',
      sourceFile: filePath,
      packageManager: 'go',
      dependencyKind: 'transitive',
      versionProvenance: 'lockfile',
    });
    if (entry) entries.push(entry);
  }

  return dedupeInventory(entries);
}

function parseGemfileLock(filePath: string, content: string): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];
  const directNames = new Set<string>();
  let section: 'specs' | 'dependencies' | undefined;

  for (const rawLine of content.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const trimmed = line.trim();

    if (trimmed === 'specs:') {
      section = 'specs';
      continue;
    }

    if (trimmed === 'DEPENDENCIES') {
      section = 'dependencies';
      continue;
    }

    if (!trimmed) continue;

    if (section === 'dependencies') {
      const depMatch = /^\s{2}([A-Za-z0-9_.-]+)/.exec(line);
      if (depMatch?.[1]) directNames.add(depMatch[1]);
      continue;
    }

    if (section !== 'specs') continue;

    const specMatch = /^\s{4}([A-Za-z0-9_.-]+) \(([^)]+)\)/.exec(line);
    if (!specMatch?.[1] || !specMatch[2]) continue;

    const entry = toInventoryEntry({
      name: specMatch[1],
      version: specMatch[2],
      ecosystem: 'RubyGems',
      sourceFile: filePath,
      packageManager: 'bundler',
      dependencyKind: directNames.has(specMatch[1]) ? 'direct' : 'transitive',
      versionProvenance: 'lockfile',
    });
    if (entry) entries.push(entry);
  }

  const withKinds = entries.map((entry) =>
    directNames.has(entry.name) ? { ...entry, dependencyKind: 'direct' as const } : entry,
  );

  return dedupeInventory(withKinds);
}

function parsePomXml(filePath: string, content: string): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];

  const dependenciesSections: string[] = [];
  let cursor = 0;

  while (cursor < content.length) {
    const dependenciesStart = content.indexOf('<dependencies>', cursor);
    if (dependenciesStart === -1) break;

    const prefix = content.slice(0, dependenciesStart);
    const lastOpenDependencyManagement = prefix.lastIndexOf('<dependencyManagement>');
    const lastCloseDependencyManagement = prefix.lastIndexOf('</dependencyManagement>');
    if (lastOpenDependencyManagement > lastCloseDependencyManagement) {
      cursor = dependenciesStart + '<dependencies>'.length;
      continue;
    }

    const lastOpenPlugin = prefix.lastIndexOf('<plugin>');
    const lastClosePlugin = prefix.lastIndexOf('</plugin>');
    if (lastOpenPlugin > lastClosePlugin) {
      cursor = dependenciesStart + '<dependencies>'.length;
      continue;
    }

    const dependenciesEnd = content.indexOf('</dependencies>', dependenciesStart);
    if (dependenciesEnd === -1) break;

    dependenciesSections.push(
      content.slice(dependenciesStart + '<dependencies>'.length, dependenciesEnd),
    );
    cursor = dependenciesEnd + '</dependencies>'.length;
  }

  const dependencyRe =
    /<dependency>[\s\S]*?<groupId>([^<]+)<\/groupId>[\s\S]*?<artifactId>([^<]+)<\/artifactId>[\s\S]*?<version>([^<]+)<\/version>[\s\S]*?<\/dependency>/g;

  for (const section of dependenciesSections) {
    for (const match of section.matchAll(dependencyRe)) {
      const groupId = match[1]?.trim();
      const artifactId = match[2]?.trim();
      const version = match[3]?.trim();
      if (!groupId || !artifactId || !version) continue;

      const entry = toInventoryEntry({
        name: `${groupId}:${artifactId}`,
        version,
        ecosystem: 'Maven',
        sourceFile: filePath,
        packageManager: 'maven',
        dependencyKind: 'direct',
        versionProvenance: 'manifest',
      });
      if (entry) entries.push(entry);
    }
  }

  return dedupeInventory(entries);
}

export function buildDependencyInventory(
  filePath: string,
  content: string,
): DependencyInventoryEntry[] {
  const basename = filePath.split('/').pop() ?? '';

  switch (basename) {
    case 'package.json':
      return parsePackageJson(filePath, content);
    case 'package-lock.json':
      return parsePackageLock(filePath, content);
    case 'pnpm-lock.yaml':
      return parsePnpmLock(filePath, content);
    case 'yarn.lock':
      return parseYarnLock(filePath, content);
    case 'requirements.txt':
      return parseRequirementsTxt(filePath, content);
    case 'Pipfile.lock':
      return parsePipfileLock(filePath, content);
    case 'poetry.lock':
      return parsePoetryLock(filePath, content);
    case 'Cargo.lock':
      return parseCargoLock(filePath, content);
    case 'go.sum':
      return parseGoSum(filePath, content);
    case 'Gemfile.lock':
      return parseGemfileLock(filePath, content);
    case 'pom.xml':
      return parsePomXml(filePath, content);
    default:
      return [];
  }
}

export function buildDependencyInventoryFromFiles(
  changedFiles: readonly { readonly path: string; readonly content?: string }[],
): DependencyInventoryEntry[] {
  const entries: DependencyInventoryEntry[] = [];

  for (const file of changedFiles) {
    if (!file.content || !isDependencyFile(file.path)) continue;
    entries.push(...buildDependencyInventory(file.path, file.content));
  }

  return dedupeInventory(entries);
}
