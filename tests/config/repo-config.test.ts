import { describe, expect, it } from 'vitest';

import { RepoConfigValidationError, parseRepoReviewConfig } from '../../src/config/repo-config.js';

describe('repo review config contracts', () => {
  it('parses instructions, path controls, trigger controls, and practical limits into a normalized repo policy', () => {
    expect(
      parseRepoReviewConfig({
        instructions: 'Focus on auth and webhook edge cases.',
        paths: {
          include: ['src/github/**'],
          exclude: ['docs/**'],
        },
        triggers: {
          automatic: true,
          commands: true,
        },
        limits: {
          maxFiles: 50,
          maxDiffLines: 1200,
        },
      }),
    ).toEqual({
      instructions: 'Focus on auth and webhook edge cases.',
      paths: {
        include: ['src/github/**'],
        exclude: ['docs/**'],
      },
      triggers: {
        automatic: true,
        commands: true,
      },
      limits: {
        maxFiles: 50,
        maxDiffLines: 1200,
      },
    });
  });

  it('fails invalid repo config with a stable REPO_CONFIG_INVALID error shape', () => {
    expect(() =>
      parseRepoReviewConfig({
        limits: {
          maxFiles: 0,
        },
      }),
    ).toThrowError(
      expect.objectContaining<Partial<RepoConfigValidationError>>({
        code: 'REPO_CONFIG_INVALID',
        issues: expect.arrayContaining([
          expect.objectContaining({
            path: 'limits.maxFiles',
          }),
        ]),
      }),
    );
  });
});
