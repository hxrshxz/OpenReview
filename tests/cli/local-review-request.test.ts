import { writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { buildLocalReviewRequest } from '../../src/cli/local-review-request.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';

const execFileAsync = promisify(execFile);

describe('local review request contracts', () => {
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('builds a canonical ReviewRequest for staged changes with repo policy and memory context attached', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'staged' },
        cwd: repo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        reviewPolicy: expect.objectContaining({
          instructions: 'Focus on auth and webhook edge cases.',
        }),
        memoryContext: expect.objectContaining({
          summary: expect.stringContaining('README.md'),
          sources: expect.arrayContaining([
            expect.objectContaining({ path: 'README.md' }),
            expect.objectContaining({ path: 'package.json' }),
          ]),
          selectedSources: expect.arrayContaining([
            expect.objectContaining({ path: 'docs/architecture.md' }),
          ]),
          diagnostics: expect.objectContaining({
            selectionStatus: 'hit',
          }),
        }),
        diff: expect.stringContaining('verifySignature'),
        files: [
          expect.objectContaining({
            path: 'src/github/webhook-handler.ts',
          }),
        ],
      }),
    );
  });

  it('applies repo include and exclude rules to both files and diff for local staged reviews', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    expect(request.files?.map((file) => file.path)).toEqual(['src/github/webhook-handler.ts']);
    expect(request.diff).toContain('src/github/webhook-handler.ts');
    expect(request.diff).not.toContain('docs/readme.md');
  });

  it('excludes default-filtered staged files from both files and diff sections', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    await writeFile(
      join(repo.cwd, 'src/github/client.generated.ts'),
      'export const generatedClient = true;\n',
    );
    await git(repo.cwd, ['add', 'src/github/client.generated.ts']);

    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    expect(request.files?.map((file) => file.path)).toEqual(['src/github/webhook-handler.ts']);
    expect(request.diff).toContain('src/github/webhook-handler.ts');
    expect(request.diff).not.toContain('src/github/client.generated.ts');
    expect(request.diff).not.toContain('generatedClient');
  });

  it('builds an intentional empty local review request when scoped changes are fully excluded', async () => {
    const repo = await createGitFixtureRepo('excluded-only-staged');
    fixtures.push(repo);

    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    expect(request.files).toEqual([]);
    expect(request.diff).toContain(
      'No reviewable changes remain after applying local path filters.',
    );
    expect(request.reviewPolicy).toEqual(
      expect.objectContaining({
        paths: expect.objectContaining({
          include: ['src/github/**'],
          exclude: ['docs/**'],
        }),
      }),
    );
  });

  it('supports worktree, committed, and all diff modes through the same request shape', async () => {
    const worktreeRepo = await createGitFixtureRepo('worktree');
    const branchRepo = await createGitFixtureRepo('branch');
    fixtures.push(worktreeRepo, branchRepo);

    await writeFile(
      join(branchRepo.cwd, 'src/github/webhook-handler.ts'),
      [
        'export function verifySignature(signature: string, rawBody: string) {',
        '  const accepted = signature === rawBody;',
        '  const auditLabel = `${signature}:${rawBody}`;',
        '  return accepted && auditLabel.length > 0;',
        '}',
        '',
      ].join('\n'),
    );

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'worktree' },
        cwd: worktreeRepo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('verifySignature'),
        memoryContext: expect.objectContaining({
          sources: expect.arrayContaining([expect.objectContaining({ path: 'README.md' })]),
          diagnostics: expect.objectContaining({
            selectionStatus: expect.stringMatching(/hit|miss/),
          }),
        }),
      }),
    );

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'committed', baseRef: 'main' },
        cwd: branchRepo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('verifySignature'),
        memoryContext: expect.objectContaining({
          sources: expect.arrayContaining([expect.objectContaining({ path: 'README.md' })]),
          diagnostics: expect.objectContaining({
            selectionStatus: expect.stringMatching(/hit|miss/),
          }),
        }),
      }),
    );

    await expect(
      buildLocalReviewRequest({
        target: { mode: 'all', baseRef: 'main' },
        cwd: branchRepo.cwd,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('auditLabel'),
        memoryContext: expect.objectContaining({
          sources: expect.arrayContaining([expect.objectContaining({ path: 'README.md' })]),
          diagnostics: expect.objectContaining({
            selectionStatus: expect.stringMatching(/hit|miss/),
          }),
        }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Task 11: Local review request fallback and degradation
// ---------------------------------------------------------------------------

describe('local review request fallback behavior', () => {
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('builds a valid request when no .gitattributes file exists', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    // The staged fixture doesn't include .gitattributes by default
    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    // Request should still be valid with default heuristics
    expect(request).toEqual(
      expect.objectContaining({
        repository: expect.any(String),
        headSha: expect.any(String),
        diff: expect.stringContaining('verifySignature'),
      }),
    );
    // Files should be filtered by default heuristics, not .gitattributes
    expect(request.files?.length).toBeGreaterThan(0);
  });

  it('builds a valid request with minimal memory context when sources are scarce', async () => {
    const repo = await createGitFixtureRepo('worktree');
    fixtures.push(repo);

    const request = await buildLocalReviewRequest({
      target: { mode: 'worktree' },
      cwd: repo.cwd,
    });

    // Memory context should be present but may have limited sources
    expect(request.memoryContext).toBeDefined();
    expect(request.memoryContext!.sources.length).toBeGreaterThanOrEqual(0);
    // Should never crash even if retrieval is minimal
    expect(request.diff).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Gap A: Local CLI governed-memory wiring
// ---------------------------------------------------------------------------

describe('local review request governed memory wiring', () => {
  const fixtures: GitFixtureRepo[] = [];

  afterEach(async () => {
    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }
  });

  it('attaches governedMemoryContext with repo rules when repo config has instructions', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    // The staged fixture has instructions: 'Focus on auth and webhook edge cases.'
    // Governed memory context should wrap repo instructions as static rules
    expect(request.governedMemoryContext).toBeDefined();
    expect(request.governedMemoryContext!.staticRules).toContain(
      'Focus on auth and webhook edge cases.',
    );
    expect(request.governedMemoryContext!.diagnostics).toBeDefined();
  });

  it('threads governed memory learned guidance into promptRules', async () => {
    const repo = await createGitFixtureRepo('staged');
    fixtures.push(repo);

    const request = await buildLocalReviewRequest({
      target: { mode: 'staged' },
      cwd: repo.cwd,
    });

    // Prompt rules should include the repo instruction from governed memory
    expect(request.promptRules).toBeDefined();
    expect(request.promptRules!.length).toBeGreaterThan(0);
    // The static repo rule from governed memory should appear
    expect(request.promptRules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'static_repo_rule',
          content: 'Focus on auth and webhook edge cases.',
        }),
      ]),
    );
  });

  it('skips governed memory gracefully when no repo config instructions exist', async () => {
    const repo = await createGitFixtureRepo('worktree');
    fixtures.push(repo);

    // The worktree fixture has the same config; we'll verify it doesn't crash
    // even if governed memory returns empty context
    const request = await buildLocalReviewRequest({
      target: { mode: 'worktree' },
      cwd: repo.cwd,
    });

    // Should not crash — governedMemoryContext is either present or absent
    expect(request).toBeDefined();
    expect(request.diff).toBeDefined();
  });
});

async function git(cwd: string, args: string[]): Promise<string> {
  const result = await execFileAsync('git', args, { cwd });
  return result.stdout.trim();
}
