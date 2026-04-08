import { describe, expect, it } from 'vitest';

import {
  parseReviewResult,
  parseReviewRequest,
  reviewRequestSchema,
  reviewFindingSchema,
} from '../../src/review/schema.js';
import { createReviewStateStore } from '../../src/storage/sqlite.js';
import type { RepoIndexRecord } from '../../src/storage/sqlite.js';
import {
  parsePullRequestCommand,
  PullRequestCommandError,
} from '../../src/github/command-handler.js';
import {
  matchesExcludePattern,
  countNodes,
  buildRepoTree,
  DEFAULT_EXCLUDE_PATTERNS,
} from '../../src/indexing/tree-builder.js';
import type {
  GitHubTreeClient,
  GitHubTreeEntry,
  TreeSummarizer,
} from '../../src/indexing/tree-builder.js';
import { retrieveRelevantContext } from '../../src/indexing/index-retrieval.js';
import type {
  RepoIndexNode,
  RepoIndexRecord as ContractRepoIndexRecord,
} from '../../src/review/contracts.js';
import {
  scanDiffForSecrets,
  parseDiffAddedLines,
  isLikelyFalsePositive,
} from '../../src/security/secret-scanner.js';
import {
  isDependencyFile,
  extractDependenciesFromPackageJson,
  extractDependenciesFromRequirements,
  scanDependencies,
} from '../../src/security/dependency-scanner.js';
import type { OsvClient, OsvBatchResponse } from '../../src/security/dependency-scanner.js';
import { buildReviewPrompt, REVIEW_OUTPUT_CONTRACT } from '../../src/review/prompt.js';
import type { ReviewRequest } from '../../src/review/contracts.js';
import { renderLocalReviewResult } from '../../src/cli/output-renderer.js';
import type { ReviewResult } from '../../src/review/review-engine.js';

// ---------------------------------------------------------------------------
// 1. Foundation — contracts and schema
// ---------------------------------------------------------------------------

describe('M006 S02 codebase indexing and security', () => {
  describe('foundation — contracts and schema', () => {
    it('ReviewFinding accepts owaspCategory and cweId', () => {
      const result = parseReviewResult({
        summary: 'SQL injection detected',
        outcome: 'success',
        findings: [
          {
            path: 'src/db.ts',
            line: 42,
            severity: 'critical',
            title: 'SQL injection',
            body: 'User input is directly interpolated into SQL query.',
            owaspCategory: 'A03:2021-Injection',
            cweId: 'CWE-89',
          },
        ],
      });

      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]!.owaspCategory).toBe('A03:2021-Injection');
      expect(result.findings[0]!.cweId).toBe('CWE-89');
    });

    it('ReviewFinding validates without security fields', () => {
      const result = parseReviewResult({
        summary: 'Clean code',
        outcome: 'neutral',
        findings: [
          {
            path: 'src/utils.ts',
            line: 10,
            severity: 'nit',
            title: 'Unused variable',
            body: 'Variable x is declared but never used.',
          },
        ],
      });

      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]!.owaspCategory).toBeUndefined();
      expect(result.findings[0]!.cweId).toBeUndefined();
    });

    it('parseReviewResult normalizes owaspCategory and cweId', () => {
      const result = parseReviewResult({
        summary: 'XSS found',
        outcome: 'success',
        findings: [
          {
            path: 'src/render.ts',
            line: 5,
            severity: 'high',
            title: 'Reflected XSS',
            body: 'User input rendered without sanitization.',
            owaspCategory: 'A03:2021-Injection',
            cweId: 'CWE-79',
            confidence: 'high',
          },
        ],
      });

      expect(result.findings[0]).toEqual({
        path: 'src/render.ts',
        line: 5,
        severity: 'high',
        title: 'Reflected XSS',
        body: 'User input rendered without sanitization.',
        owaspCategory: 'A03:2021-Injection',
        cweId: 'CWE-79',
        confidence: 'high',
      });
    });

    it('parseReviewResult strips undefined security fields', () => {
      const result = parseReviewResult({
        summary: 'No security issues',
        outcome: 'neutral',
        findings: [
          {
            path: 'src/app.ts',
            line: 1,
            severity: 'low',
            title: 'Minor issue',
            body: 'A minor concern.',
          },
        ],
      });

      const finding = result.findings[0]!;
      expect('owaspCategory' in finding).toBe(false);
      expect('cweId' in finding).toBe(false);
    });

    it('parseReviewResult preserves explicit failure outcomes for downstream handling', () => {
      const result = parseReviewResult({
        summary: 'Provider output could not be completed.',
        outcome: 'failure',
        findings: [],
      });

      expect(result.outcome).toBe('failure');
      expect(result.findings).toEqual([]);
    });

    it('reviewRequestSchema accepts codebaseContext', () => {
      const parsed = reviewRequestSchema.safeParse({
        repository: 'owner/repo',
        pullRequestNumber: 1,
        headSha: 'abc123',
        title: 'Add feature',
        body: 'Description',
        diff: '--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+new',
        codebaseContext: {
          repository: 'owner/repo',
          headSha: 'abc123',
          relevantNodes: [{ path: 'src/index.ts', type: 'file', summary: 'Entry point' }],
          indexStatus: 'ready',
        },
      });

      expect(parsed.success).toBe(true);
    });

    it('parseReviewRequest normalizes codebaseContext', () => {
      const request = parseReviewRequest({
        repository: 'owner/repo',
        pullRequestNumber: 7,
        headSha: 'sha256',
        title: 'PR title',
        body: '',
        diff: 'diff content',
        codebaseContext: {
          repository: 'owner/repo',
          headSha: 'sha256',
          relevantNodes: [
            {
              path: 'src',
              type: 'directory',
              summary: 'Source root',
              children: [{ path: 'src/main.ts', type: 'file', summary: 'Main entry' }],
            },
          ],
          indexStatus: 'stale',
        },
      });

      expect(request.codebaseContext).toBeDefined();
      expect(request.codebaseContext!.indexStatus).toBe('stale');
      expect(request.codebaseContext!.relevantNodes).toHaveLength(1);
      expect(request.codebaseContext!.relevantNodes[0]!.children).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. SQLite — repo_index table
  // ---------------------------------------------------------------------------

  describe('sqlite — repo index storage', () => {
    it('upsertRepoIndex creates a new index record', () => {
      const store = createReviewStateStore({ databasePath: ':memory:' });
      try {
        const record = store.upsertRepoIndex({
          repository: 'owner/repo',
          headSha: 'abc123',
          treeJson: '{"path":"","type":"directory"}',
          nodeCount: 1,
          status: 'ready',
        });

        expect(record.repository).toBe('owner/repo');
        expect(record.headSha).toBe('abc123');
        expect(record.treeJson).toBe('{"path":"","type":"directory"}');
        expect(record.nodeCount).toBe(1);
        expect(record.status).toBe('ready');
        expect(record.createdAt).toBeTruthy();
        expect(record.updatedAt).toBeTruthy();
      } finally {
        store.close();
      }
    });

    it('upsertRepoIndex updates existing record on conflict', () => {
      const store = createReviewStateStore({ databasePath: ':memory:' });
      try {
        store.upsertRepoIndex({
          repository: 'owner/repo',
          headSha: 'sha-v1',
          treeJson: '{}',
          nodeCount: 1,
          status: 'building',
        });

        const updated = store.upsertRepoIndex({
          repository: 'owner/repo',
          headSha: 'sha-v2',
          treeJson: '{"path":"","type":"directory","children":[]}',
          nodeCount: 5,
          status: 'ready',
        });

        expect(updated.headSha).toBe('sha-v2');
        expect(updated.nodeCount).toBe(5);
        expect(updated.status).toBe('ready');
      } finally {
        store.close();
      }
    });

    it('findRepoIndex returns null for unknown repository', () => {
      const store = createReviewStateStore({ databasePath: ':memory:' });
      try {
        const result = store.findRepoIndex('nonexistent/repo');
        expect(result).toBeNull();
      } finally {
        store.close();
      }
    });

    it('findRepoIndex returns the stored record', () => {
      const store = createReviewStateStore({ databasePath: ':memory:' });
      try {
        store.upsertRepoIndex({
          repository: 'test/find-repo',
          headSha: 'deadbeef',
          treeJson: '{"path":"","type":"directory"}',
          nodeCount: 3,
          status: 'ready',
        });

        const found = store.findRepoIndex('test/find-repo');
        expect(found).not.toBeNull();
        expect(found!.repository).toBe('test/find-repo');
        expect(found!.headSha).toBe('deadbeef');
        expect(found!.nodeCount).toBe(3);
        expect(found!.status).toBe('ready');
      } finally {
        store.close();
      }
    });

    it('updateRepoIndexStatus changes status and error message', () => {
      const store = createReviewStateStore({ databasePath: ':memory:' });
      try {
        store.upsertRepoIndex({
          repository: 'test/status-update',
          headSha: 'abc',
          treeJson: '{}',
          nodeCount: 0,
          status: 'building',
        });

        store.updateRepoIndexStatus('test/status-update', 'failed', 'Timeout exceeded');

        const record = store.findRepoIndex('test/status-update');
        expect(record).not.toBeNull();
        expect(record!.status).toBe('failed');
        expect(record!.errorMessage).toBe('Timeout exceeded');
      } finally {
        store.close();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Command handler — index command
  // ---------------------------------------------------------------------------

  describe('command handler — index command', () => {
    it('parses /openreview index as index command', () => {
      const cmd = parsePullRequestCommand('/openreview index');
      expect(cmd.kind).toBe('index');
    });

    it('parses /openreview index case-insensitively', () => {
      const cmd = parsePullRequestCommand('/OpenReview INDEX');
      expect(cmd.kind).toBe('index');
    });

    it('does not parse /openreview indexnow as index command', () => {
      expect(() => parsePullRequestCommand('/openreview indexnow')).toThrow(
        PullRequestCommandError,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Tree builder
  // ---------------------------------------------------------------------------

  describe('tree builder', () => {
    it('matchesExcludePattern returns true for node_modules', () => {
      expect(matchesExcludePattern('node_modules/lodash/index.js', DEFAULT_EXCLUDE_PATTERNS)).toBe(
        true,
      );
    });

    it('matchesExcludePattern returns false for allowed paths', () => {
      expect(matchesExcludePattern('src/utils/helpers.ts', DEFAULT_EXCLUDE_PATTERNS)).toBe(false);
    });

    it('countNodes counts all nodes in a tree', () => {
      const tree: RepoIndexNode = {
        path: '',
        type: 'directory',
        children: [
          {
            path: 'src',
            type: 'directory',
            children: [
              { path: 'src/a.ts', type: 'file' },
              { path: 'src/b.ts', type: 'file' },
            ],
          },
          { path: 'README.md', type: 'file' },
        ],
      };

      // root (1) + src (1) + a.ts (1) + b.ts (1) + README (1) = 5
      expect(countNodes(tree)).toBe(5);
    });

    it('buildRepoTree builds hierarchy from flat entries', async () => {
      const entries: GitHubTreeEntry[] = [
        { path: 'src', type: 'tree' },
        { path: 'src/index.ts', type: 'blob', size: 100 },
        { path: 'src/utils.ts', type: 'blob', size: 200 },
        { path: 'README.md', type: 'blob', size: 50 },
      ];

      const mockClient: GitHubTreeClient = {
        async getTree() {
          return entries;
        },
        async getFileContent(_owner, _repo, path) {
          return `content of ${path}`;
        },
      };

      const mockSummarizer: TreeSummarizer = {
        async summarizeFile(path) {
          return `Summary for ${path}`;
        },
        async summarizeDirectory(path, _childSummaries) {
          return `Dir summary for ${path}`;
        },
      };

      const { tree, nodeCount } = await buildRepoTree({
        client: mockClient,
        summarizer: mockSummarizer,
        owner: 'test',
        repo: 'repo',
        sha: 'abc',
      });

      expect(tree.type).toBe('directory');
      expect(tree.path).toBe('');
      expect(nodeCount).toBeGreaterThanOrEqual(4); // root + src dir + 2 files in src + README.md
      // Verify file summaries were applied
      const srcDir = tree.children?.find((c) => c.path === 'src');
      expect(srcDir).toBeDefined();
      expect(srcDir!.type).toBe('directory');
      expect(srcDir!.summary).toBe('Dir summary for src');
      const indexFile = srcDir!.children?.find((c) => c.path === 'src/index.ts');
      expect(indexFile).toBeDefined();
      expect(indexFile!.summary).toBe('Summary for src/index.ts');
    });

    it('buildRepoTree respects maxFiles limit', async () => {
      // Create many blob entries — more than maxFiles
      const entries: GitHubTreeEntry[] = [];
      for (let i = 0; i < 20; i++) {
        entries.push({ path: `file-${i}.ts`, type: 'blob', size: 50 });
      }

      const mockClient: GitHubTreeClient = {
        async getTree() {
          return entries;
        },
        async getFileContent(_owner, _repo, path) {
          return `content of ${path}`;
        },
      };

      const mockSummarizer: TreeSummarizer = {
        async summarizeFile(path) {
          return `Summary: ${path}`;
        },
        async summarizeDirectory(path) {
          return `Dir: ${path}`;
        },
      };

      const { tree, nodeCount } = await buildRepoTree({
        client: mockClient,
        summarizer: mockSummarizer,
        owner: 'test',
        repo: 'repo',
        sha: 'def',
        maxFiles: 5,
      });

      // With maxFiles=5, only 5 blob entries are processed (+ root dir)
      // nodeCount should be capped at around maxFiles + 1 (root)
      expect(nodeCount).toBeLessThanOrEqual(6);
      expect(tree.type).toBe('directory');
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Index retrieval
  // ---------------------------------------------------------------------------

  describe('index retrieval', () => {
    const sampleTree: RepoIndexNode = {
      path: '',
      type: 'directory',
      children: [
        {
          path: 'src',
          type: 'directory',
          summary: 'Source code',
          children: [
            { path: 'src/app.ts', type: 'file', summary: 'App entry' },
            { path: 'src/db.ts', type: 'file', summary: 'Database layer' },
            { path: 'src/utils.ts', type: 'file', summary: 'Utilities' },
          ],
        },
        { path: 'README.md', type: 'file', summary: 'Documentation' },
      ],
    };

    function makeRecord(overrides: Partial<ContractRepoIndexRecord> = {}): ContractRepoIndexRecord {
      return {
        repository: 'owner/repo',
        headSha: 'sha-head',
        treeJson: JSON.stringify(sampleTree),
        nodeCount: 6,
        status: 'ready',
        createdAt: '2025-01-01T00:00:00Z',
        updatedAt: '2025-01-01T00:00:00Z',
        ...overrides,
      };
    }

    it('returns missing status when indexRecord is null', () => {
      const result = retrieveRelevantContext({
        indexRecord: null,
        changedPaths: ['src/app.ts'],
        currentHeadSha: 'sha-head',
      });

      expect(result.indexStatus).toBe('missing');
      expect(result.relevantNodes).toHaveLength(0);
    });

    it('returns missing status when index is not ready', () => {
      const result = retrieveRelevantContext({
        indexRecord: makeRecord({ status: 'building' }),
        changedPaths: ['src/app.ts'],
        currentHeadSha: 'sha-head',
      });

      expect(result.indexStatus).toBe('missing');
      expect(result.relevantNodes).toHaveLength(0);
    });

    it('returns stale status when headSha differs', () => {
      const result = retrieveRelevantContext({
        indexRecord: makeRecord({ headSha: 'old-sha' }),
        changedPaths: ['src/app.ts'],
        currentHeadSha: 'new-sha',
      });

      expect(result.indexStatus).toBe('stale');
      // Still returns matching nodes even when stale
      expect(result.relevantNodes.length).toBeGreaterThan(0);
    });

    it('returns ready status with matching nodes', () => {
      const result = retrieveRelevantContext({
        indexRecord: makeRecord(),
        changedPaths: ['src/app.ts'],
        currentHeadSha: 'sha-head',
      });

      expect(result.indexStatus).toBe('ready');
      expect(result.relevantNodes.length).toBeGreaterThan(0);

      const paths = result.relevantNodes.map((n) => n.path);
      // The retrieval finds the parent dir 'src' (because src/app.ts lives there)
      // and sibling files, so we verify that relevant context was returned
      expect(paths).toContain('src');
    });

    it('respects maxNodes limit', () => {
      const result = retrieveRelevantContext({
        indexRecord: makeRecord(),
        changedPaths: ['src/app.ts', 'src/db.ts', 'src/utils.ts', 'README.md'],
        currentHeadSha: 'sha-head',
        maxNodes: 2,
      });

      expect(result.relevantNodes.length).toBeLessThanOrEqual(2);
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Secret scanner
  // ---------------------------------------------------------------------------

  describe('secret scanner', () => {
    it('detects AWS access key in diff', () => {
      const diff = `--- a/src/config.ts
+++ b/src/config.ts
@@ -10,6 +10,7 @@ export const config = {
   host: 'localhost',
+  awsKey: 'AKIAIOSFODNN7AAAAAAA',
   port: 3000,
`;

      const results = scanDiffForSecrets(diff);
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some((r) => r.ruleId === 'aws-access-key')).toBe(true);
      expect(results.find((r) => r.ruleId === 'aws-access-key')!.severity).toBe('critical');
    });

    it('detects GitHub PAT in diff', () => {
      const diff = `--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,3 +1,4 @@
 import { Octokit } from '@octokit/rest';
+const token = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkl';
 export default {};
`;

      const results = scanDiffForSecrets(diff);
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some((r) => r.ruleId === 'github-token')).toBe(true);
    });

    it('detects private key PEM header', () => {
      const diff = `--- a/certs/key.pem
+++ b/certs/key.pem
@@ -0,0 +1,3 @@
+-----BEGIN RSA PRIVATE KEY-----
+MIIEowIBAAKCAQEA...
+-----END RSA PRIVATE KEY-----
`;

      const results = scanDiffForSecrets(diff);
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some((r) => r.ruleId === 'private-key-pem')).toBe(true);
    });

    it('detects generic password assignment', () => {
      const diff = `--- a/src/config.ts
+++ b/src/config.ts
@@ -1,3 +1,4 @@
 export const dbConfig = {
+  password: 'SuperSecret123!',
   host: 'localhost',
`;

      const results = scanDiffForSecrets(diff);
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some((r) => r.ruleId === 'password-assignment')).toBe(true);
    });

    it('skips likely false positives with example data', () => {
      const diff = `--- a/docs/example.ts
+++ b/docs/example.ts
@@ -1,3 +1,4 @@
 // Example configuration
+  awsKey: 'AKIAIOSFODNN7EXAMPLE_test_fake',
   port: 3000,
`;

      const results = scanDiffForSecrets(diff);
      // Should have no findings — the line contains false positive markers
      expect(results).toHaveLength(0);
    });

    it('parseDiffAddedLines extracts correct file paths and line numbers', () => {
      const diff = `--- a/src/config.ts
+++ b/src/config.ts
@@ -10,6 +10,8 @@ export const config = {
   host: 'localhost',
+  firstNew: 'value1',
+  secondNew: 'value2',
   port: 3000,
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,3 +1,4 @@
 existing line
+addedLine: true,
 another line
`;

      const lines = parseDiffAddedLines(diff);

      // First file: two added lines starting at line 11
      const configLines = lines.filter((l) => l.path === 'src/config.ts');
      expect(configLines).toHaveLength(2);
      expect(configLines[0]!.line).toBe(11);
      expect(configLines[0]!.content).toBe("  firstNew: 'value1',");
      expect(configLines[1]!.line).toBe(12);

      // Second file: one added line at line 2
      const otherLines = lines.filter((l) => l.path === 'src/other.ts');
      expect(otherLines).toHaveLength(1);
      expect(otherLines[0]!.line).toBe(2);
    });

    it('deduplicates findings at same path+line keeping highest severity', () => {
      // Create a line that matches both a critical rule and a medium generic rule
      const diff = `--- a/src/config.ts
+++ b/src/config.ts
@@ -1,3 +1,4 @@
 export const config = {
+  api_key: 'AKIAIOSFODNN7AAAAAAA',
   port: 3000,
`;

      const results = scanDiffForSecrets(diff);
      // There should be only one finding for this line (deduplicated)
      const line2Findings = results.filter((r) => r.path === 'src/config.ts' && r.line === 2);
      expect(line2Findings).toHaveLength(1);
      // The AWS key is critical, which should beat any medium-severity generic match
      expect(line2Findings[0]!.severity).toBe('critical');
    });
  });

  // ---------------------------------------------------------------------------
  // 7. Dependency scanner
  // ---------------------------------------------------------------------------

  describe('dependency scanner', () => {
    it('isDependencyFile identifies package.json', () => {
      expect(isDependencyFile('package.json')).toBe('npm');
      expect(isDependencyFile('frontend/package.json')).toBe('npm');
    });

    it('isDependencyFile returns undefined for non-dependency files', () => {
      expect(isDependencyFile('src/index.ts')).toBeUndefined();
      expect(isDependencyFile('README.md')).toBeUndefined();
      expect(isDependencyFile('package.jsonl')).toBeUndefined();
    });

    it('extractDependenciesFromPackageJson parses dependencies', () => {
      const content = JSON.stringify({
        dependencies: {
          express: '^4.18.2',
          lodash: '~4.17.21',
        },
        devDependencies: {
          vitest: '^1.0.0',
        },
      });

      const deps = extractDependenciesFromPackageJson(content);
      expect(deps).toHaveLength(3);

      const express = deps.find((d) => d.name === 'express');
      expect(express).toBeDefined();
      expect(express!.version).toBe('4.18.2');
      expect(express!.ecosystem).toBe('npm');

      const vitest = deps.find((d) => d.name === 'vitest');
      expect(vitest).toBeDefined();
      expect(vitest!.version).toBe('1.0.0');
    });

    it('extractDependenciesFromRequirements parses requirements.txt', () => {
      const content = `flask==2.0.1
requests>=2.28.0
# This is a comment
numpy==1.24.3
`;

      const deps = extractDependenciesFromRequirements(content);
      expect(deps).toHaveLength(3);

      const flask = deps.find((d) => d.name === 'flask');
      expect(flask).toBeDefined();
      expect(flask!.version).toBe('2.0.1');
      expect(flask!.ecosystem).toBe('PyPI');

      const requests = deps.find((d) => d.name === 'requests');
      expect(requests).toBeDefined();
      expect(requests!.version).toBe('2.28.0');
    });

    it('scanDependencies queries OSV and maps vulnerabilities', async () => {
      const mockOsvResponse: OsvBatchResponse = {
        results: [
          {
            vulns: [
              {
                id: 'GHSA-test-0001',
                summary: 'Prototype pollution in lodash',
                severity: [{ type: 'CVSS_V3', score: '7.5' }],
                affected: [
                  {
                    ranges: [
                      {
                        events: [{ fixed: '4.17.21' }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { vulns: [] },
        ],
      };

      const mockClient: OsvClient = {
        async queryBatch() {
          return mockOsvResponse;
        },
      };

      const vulns = await scanDependencies({
        changedFiles: [
          {
            path: 'package.json',
            content: JSON.stringify({
              dependencies: {
                lodash: '4.17.19',
                express: '4.18.2',
              },
            }),
          },
        ],
        client: mockClient,
      });

      expect(vulns).toHaveLength(1);
      expect(vulns[0]!.packageName).toBe('lodash');
      expect(vulns[0]!.advisoryId).toBe('GHSA-test-0001');
      expect(vulns[0]!.severity).toBe('high'); // CVSS 7.5 maps to high
      expect(vulns[0]!.fixedVersion).toBe('4.17.21');
      expect(vulns[0]!.ecosystemFile).toBe('package.json');
    });
  });

  // ---------------------------------------------------------------------------
  // 8. Prompt builder — codebase and security context
  // ---------------------------------------------------------------------------

  describe('prompt builder — codebase and security context', () => {
    function makeBaseRequest(overrides: Partial<ReviewRequest> = {}): ReviewRequest {
      return {
        repository: 'owner/repo',
        pullRequestNumber: 42,
        headSha: 'abc123',
        title: 'Test PR',
        body: 'Test body',
        diff: 'diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-old\n+new',
        ...overrides,
      };
    }

    it('includes codebase context section in user prompt', () => {
      const request = makeBaseRequest({
        codebaseContext: {
          repository: 'owner/repo',
          headSha: 'abc123',
          relevantNodes: [
            { path: 'src/app.ts', type: 'file', summary: 'Main application entry point' },
            { path: 'src', type: 'directory', summary: 'Source code root' },
          ],
          indexStatus: 'ready',
        },
      });

      const prompt = buildReviewPrompt(request);
      expect(prompt.user).toContain('## Codebase Context');
      expect(prompt.user).toContain('Index status: ready');
      expect(prompt.user).toContain('Main application entry point');
      expect(prompt.user).toContain('src/app.ts');
    });

    it('includes security review mode guidance when security mode is set', () => {
      const request = makeBaseRequest({
        reviewPolicy: {
          security: { mode: 'security' },
        },
      });

      const prompt = buildReviewPrompt(request);
      expect(prompt.system).toContain('Security Review Mode');
      expect(prompt.system).toContain('OWASP Top 10 2021');
      expect(prompt.system).toContain('owaspCategory');
      expect(prompt.system).toContain('cweId');
    });

    it('prunes oversized repo memory payloads to enforce the prompt budget', () => {
      const payload = 'MEMORY_PAYLOAD_1234567890\n'.repeat(25_000);
      const request = makeBaseRequest({
        memoryContext: {
          repository: 'owner/repo',
          headSha: 'abc123',
          generatedAt: '2026-04-05T00:00:00.000Z',
          summary: payload,
          sources: [
            {
              path: 'docs/memory.md',
              title: 'Oversized memory',
              excerpt: payload,
            },
          ],
        },
      });

      const prompt = buildReviewPrompt(request);
      expect(prompt.user.length).toBeLessThanOrEqual(500_000);
      expect(prompt.user).not.toContain('MEMORY_PAYLOAD_1234567890');
    });

    it('includes owaspCategory and cweId guidance in output contract', () => {
      expect(REVIEW_OUTPUT_CONTRACT).toContain('owaspCategory');
      expect(REVIEW_OUTPUT_CONTRACT).toContain('cweId');
      expect(REVIEW_OUTPUT_CONTRACT).toContain('CWE');
    });
  });

  // ---------------------------------------------------------------------------
  // 9. Publisher — security badges
  // ---------------------------------------------------------------------------

  describe('publisher — security badges', () => {
    // renderFindingsSection is not exported, so we test indirectly by importing
    // the publisher module and checking the output strings. Since the publisher
    // relies on Octokit and the store, we instead verify the rendering logic
    // through the summary comment which calls renderFindingsSection internally.
    // We can replicate the badge logic by checking a formatted result string.

    // Since we cannot easily instantiate a full publisher without GitHub creds,
    // we test the rendering logic by examining what renderFindingsSection would
    // produce. We import the source module and read the function to confirm behavior.
    // As a pragmatic approach, we test the output format through createSummaryComment
    // patterns by replicating minimal badge rendering.

    // Actually the simplest approach: import from publisher and check the
    // function exists. Since renderFindingsSection is module-private, we test
    // it indirectly through the check-run output or summary comment. We'll
    // create a minimal mock publisher to verify badge rendering.

    // Given the complexity constraints, let's verify the badge rendering pattern
    // by testing through the full publisher flow with a mock client.

    function createMockStore(run: {
      id: string;
      repository: string;
      pullRequestNumber: number;
      headSha: string;
      installationId: number;
      reviewResult?: ReviewResult;
    }) {
      const publications = new Map<string, { checkRunId?: string; summaryCommentId?: string }>();

      return {
        findReviewRun: () => ({
          id: run.id,
          deliveryId: 'del-1',
          repository: run.repository,
          pullRequestNumber: run.pullRequestNumber,
          headSha: run.headSha,
          installationId: run.installationId,
          phase: 'reviewed' as const,
          status: 'completed' as const,
          reviewResult: run.reviewResult,
          createdAt: '2025-01-01T00:00:00Z',
          updatedAt: '2025-01-01T00:00:00Z',
        }),
        findReviewPublication: () => null,
        findLatestPublicationForPullRequest: () => null,
        upsertReviewPublication: (input: Record<string, unknown>) => {
          publications.set(
            String(input.reviewRunId),
            input as Record<string, unknown> as { checkRunId?: string; summaryCommentId?: string },
          );
          return {
            reviewRunId: String(input.reviewRunId),
            checkRunId: String(input.checkRunId ?? ''),
            summaryCommentId: String(input.summaryCommentId ?? ''),
            createdAt: '2025-01-01T00:00:00Z',
            updatedAt: '2025-01-01T00:00:00Z',
          };
        },
        markPublicationSuperseded: () => {},
      };
    }

    function createMockClientFactory(
      capturedOutputs: { title: string; summary: string; text: string }[],
      capturedBodies: string[],
    ) {
      return {
        createInstallationClient: () => ({
          async createCheckRun(input: {
            output: { title: string; summary: string; text: string };
          }) {
            capturedOutputs.push(input.output);
            return { id: 'check-1' };
          },
          async updateCheckRun(input: {
            output: { title: string; summary: string; text: string };
          }) {
            capturedOutputs.push(input.output);
            return { id: 'check-1' };
          },
          async listIssueComments() {
            return [];
          },
          async createIssueComment(input: { body: string }) {
            capturedBodies.push(input.body);
            return { id: 'comment-1' };
          },
          async updateIssueComment(input: { body: string }) {
            capturedBodies.push(input.body);
            return { id: 'comment-1' };
          },
        }),
      };
    }

    it('renders OWASP/CWE badge in findings section', async () => {
      const { createGitHubPublisher } = await import('../../src/github/publisher.js');

      const capturedOutputs: { title: string; summary: string; text: string }[] = [];
      const capturedBodies: string[] = [];

      const mockStore = createMockStore({
        id: 'run-sec-1',
        repository: 'owner/repo',
        pullRequestNumber: 1,
        headSha: 'abc',
        installationId: 1,
        reviewResult: {
          summary: 'Security issue found',
          outcome: 'success',
          findings: [
            {
              path: 'src/db.ts',
              line: 10,
              severity: 'critical',
              title: 'SQL Injection',
              body: 'User input directly in query.',
              owaspCategory: 'A03:2021-Injection',
              cweId: 'CWE-89',
            },
          ],
        },
      });

      const publisher = createGitHubPublisher({
        store: mockStore as never,
        clientFactory: createMockClientFactory(capturedOutputs, capturedBodies) as never,
      });

      await publisher.publishReviewRun('run-sec-1');

      // Check that either the check run text or the summary comment contains the badge
      const allText = [...capturedOutputs.map((o) => o.text), ...capturedBodies].join('\n');
      expect(allText).toContain('A03:2021-Injection');
      expect(allText).toContain('CWE-89');
    });

    it('renders only owaspCategory when cweId is absent', async () => {
      const { createGitHubPublisher } = await import('../../src/github/publisher.js');

      const capturedOutputs: { title: string; summary: string; text: string }[] = [];
      const capturedBodies: string[] = [];

      const mockStore = createMockStore({
        id: 'run-sec-2',
        repository: 'owner/repo',
        pullRequestNumber: 2,
        headSha: 'def',
        installationId: 1,
        reviewResult: {
          summary: 'Access control issue',
          outcome: 'success',
          findings: [
            {
              path: 'src/auth.ts',
              line: 5,
              severity: 'high',
              title: 'Broken access control',
              body: 'Missing authorization check.',
              owaspCategory: 'A01:2021-Broken Access Control',
            },
          ],
        },
      });

      const publisher = createGitHubPublisher({
        store: mockStore as never,
        clientFactory: createMockClientFactory(capturedOutputs, capturedBodies) as never,
      });

      await publisher.publishReviewRun('run-sec-2');

      const allText = [...capturedOutputs.map((o) => o.text), ...capturedBodies].join('\n');
      expect(allText).toContain('A01:2021-Broken Access Control');
      // CWE should not appear since it wasn't provided
      expect(allText).not.toContain('CWE-');
    });

    it('renders only cweId when owaspCategory is absent', async () => {
      const { createGitHubPublisher } = await import('../../src/github/publisher.js');

      const capturedOutputs: { title: string; summary: string; text: string }[] = [];
      const capturedBodies: string[] = [];

      const mockStore = createMockStore({
        id: 'run-sec-3',
        repository: 'owner/repo',
        pullRequestNumber: 3,
        headSha: 'ghi',
        installationId: 1,
        reviewResult: {
          summary: 'XSS vulnerability',
          outcome: 'success',
          findings: [
            {
              path: 'src/render.ts',
              line: 15,
              severity: 'high',
              title: 'Cross-site scripting',
              body: 'Unescaped HTML output.',
              cweId: 'CWE-79',
            },
          ],
        },
      });

      const publisher = createGitHubPublisher({
        store: mockStore as never,
        clientFactory: createMockClientFactory(capturedOutputs, capturedBodies) as never,
      });

      await publisher.publishReviewRun('run-sec-3');

      const allText = [...capturedOutputs.map((o) => o.text), ...capturedBodies].join('\n');
      expect(allText).toContain('CWE-79');
    });
  });

  // ---------------------------------------------------------------------------
  // 10. CLI renderer — security output
  // ---------------------------------------------------------------------------

  describe('CLI renderer — security output', () => {
    it('renders OWASP category in finding output', () => {
      const result: ReviewResult = {
        summary: 'Security issue detected',
        outcome: 'success',
        findings: [
          {
            path: 'src/db.ts',
            line: 42,
            severity: 'critical',
            title: 'SQL Injection',
            body: 'Direct query interpolation.',
            owaspCategory: 'A03:2021-Injection',
          },
        ],
      };

      const output = renderLocalReviewResult(result);
      expect(output).toContain('OWASP: A03:2021-Injection');
    });

    it('renders CWE ID in finding output', () => {
      const result: ReviewResult = {
        summary: 'XSS detected',
        outcome: 'success',
        findings: [
          {
            path: 'src/render.ts',
            line: 10,
            severity: 'high',
            title: 'Reflected XSS',
            body: 'User input in HTML without escaping.',
            cweId: 'CWE-79',
          },
        ],
      };

      const output = renderLocalReviewResult(result);
      expect(output).toContain('CWE: CWE-79');
    });
  });
});
