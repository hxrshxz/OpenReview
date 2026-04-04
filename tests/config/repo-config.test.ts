import { describe, expect, it } from 'vitest';

import {
  isRepoPathIncluded,
  RepoConfigValidationError,
  parseRepoReviewConfig,
} from '../../src/config/repo-config.js';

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

  it('keeps plain-English instructions intact while applying nested include and exclude path rules', () => {
    const config = parseRepoReviewConfig({
      instructions: 'Explain the impact in plain English and focus on webhook edge cases.',
      paths: {
        include: ['src/github/**'],
        exclude: ['src/github/**/*.md'],
      },
    });

    expect(config.instructions).toBe('Explain the impact in plain English and focus on webhook edge cases.');
    expect(isRepoPathIncluded('src/github/webhook-handler.ts', config)).toBe(true);
    expect(isRepoPathIncluded('src/github/nested/command-handler.ts', config)).toBe(true);
    expect(isRepoPathIncluded('src/github/nested/notes.md', config)).toBe(false);
    expect(isRepoPathIncluded('src/review/review-engine.ts', config)).toBe(false);
  });
});
