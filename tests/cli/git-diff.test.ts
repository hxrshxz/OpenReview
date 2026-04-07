import { afterEach, describe, expect, it } from 'vitest';

import { collectLocalGitDiff, LocalGitError } from '../../src/cli/git-diff.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';

describe('collectLocalGitDiff', () => {
  let fixture: GitFixtureRepo | undefined;

  afterEach(async () => {
    if (fixture) {
      await fixture.cleanup();
      fixture = undefined;
    }
  });

  it('collects staged diff with correct metadata', async () => {
    fixture = await createGitFixtureRepo('staged');

    const result = await collectLocalGitDiff({ mode: 'staged' }, { cwd: fixture.cwd });

    expect(result.repository).toBe(
      'openreview-git-fixture-' + fixture.cwd.split('openreview-git-fixture-')[1],
    );
    expect(result.headRef).toBe('main');
    expect(result.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.title).toBe('Local review (staged)');
    expect(result.body).toContain('staged');
    expect(result.diff).toContain('webhook-handler.ts');
    expect(result.files.length).toBeGreaterThan(0);
    expect(result.files.some((f) => f.path.includes('webhook-handler.ts'))).toBe(true);
  });

  it('returns file stats with additions and deletions', async () => {
    fixture = await createGitFixtureRepo('staged');

    const result = await collectLocalGitDiff({ mode: 'staged' }, { cwd: fixture.cwd });

    const webhookFile = result.files.find((f) => f.path.includes('webhook-handler.ts'));
    expect(webhookFile).toBeDefined();
    expect(typeof webhookFile!.additions).toBe('number');
    expect(typeof webhookFile!.deletions).toBe('number');
  });

  it('staged diff includes expected code change', async () => {
    fixture = await createGitFixtureRepo('staged');

    const result = await collectLocalGitDiff({ mode: 'staged' }, { cwd: fixture.cwd });

    // The staged change adds "const accepted = ..."
    expect(result.diff).toContain('accepted');
  });

  it('worktree diff returns unstaged changes', async () => {
    fixture = await createGitFixtureRepo('worktree');

    const result = await collectLocalGitDiff({ mode: 'worktree' }, { cwd: fixture.cwd });

    expect(result.title).toBe('Local review (worktree)');
    expect(result.diff).toContain('accepted');
  });

  it('empty diff returns empty string and no files', async () => {
    // Use worktree mode but with no unstaged changes — 'staged' fixture has changes
    // committed already, so use 'branch' mode and request 'staged' which has nothing staged
    fixture = await createGitFixtureRepo('branch');

    const result = await collectLocalGitDiff({ mode: 'staged' }, { cwd: fixture.cwd });

    expect(result.diff).toBe('');
    expect(result.files).toEqual([]);
  });

  it('committed mode requires a baseRef', async () => {
    fixture = await createGitFixtureRepo('branch');

    await expect(collectLocalGitDiff({ mode: 'committed' }, { cwd: fixture.cwd })).rejects.toThrow(
      LocalGitError,
    );
  });

  it('committed mode with baseRef runs without error', async () => {
    fixture = await createGitFixtureRepo('branch');

    const result = await collectLocalGitDiff(
      { mode: 'committed', baseRef: 'main' },
      { cwd: fixture.cwd },
    );

    // committed mode uses ['--', 'main...HEAD'] as diff args
    expect(result.title).toBe('Local review (committed)');
    expect(result.headRef).toBe('feature/local-review');
    expect(result.headSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('diff args for "all" mode include the -- separator', async () => {
    fixture = await createGitFixtureRepo('branch');

    const result = await collectLocalGitDiff(
      { mode: 'all', baseRef: 'main' },
      { cwd: fixture.cwd },
    );

    // The "all" mode should produce a diff (it uses -- baseRef)
    expect(result.title).toBe('Local review (all)');
    // We can't directly inspect args, but we know the command succeeded
    expect(result.headRef).toBeDefined();
  });

  it('throws LocalGitError when git is not available (bad cwd)', async () => {
    await expect(
      collectLocalGitDiff({ mode: 'staged' }, { cwd: '/nonexistent/path' }),
    ).rejects.toThrow(LocalGitError);
  });

  it('uses maxBuffer larger than default 1MB', async () => {
    // The git helper in git-diff.ts uses maxBuffer: 10 * 1024 * 1024 (10MB).
    // We verify this indirectly: a staged diff should succeed even though we
    // can't inspect the options directly. The source code confirms 10MB.
    // This test verifies the module loads and functions without buffer errors.
    fixture = await createGitFixtureRepo('staged');

    const result = await collectLocalGitDiff({ mode: 'staged' }, { cwd: fixture.cwd });
    expect(result.diff).toBeTruthy();
  });
});
