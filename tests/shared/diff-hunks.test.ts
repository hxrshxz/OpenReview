import { describe, expect, it } from 'vitest';

import { parseDiffHunks } from '../../src/shared/diff-hunks.js';

describe('parseDiffHunks', () => {
  it('extracts destination paths, changed line ranges, and hunk metadata from multi-file diffs', () => {
    const diff = [
      'diff --git a/src/alpha.ts b/src/alpha.ts',
      'index 1111111..2222222 100644',
      '--- a/src/alpha.ts',
      '+++ b/src/alpha.ts',
      '@@ -1,4 +1,5 @@ export function alpha() {',
      ' const one = 1;',
      '-const two = 2;',
      '+const two = 20;',
      '+const three = 3;',
      ' return one + two;',
      ' }',
      '@@ -10,3 +11,4 @@ export function beta() {',
      ' const keep = true;',
      '-return keep;',
      '+const next = keep && true;',
      '+return next;',
      ' }',
      'diff --git a/src/gamma.ts b/src/gamma.ts',
      'index 3333333..4444444 100644',
      '--- a/src/gamma.ts',
      '+++ b/src/gamma.ts',
      '@@ -3,2 +3,2 @@ export const gamma = () => {',
      '-  return false;',
      '+  return true;',
      ' };',
    ].join('\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/src/alpha.ts',
        binary: false,
        renameOnly: false,
        changedLineRanges: [
          { start: 2, end: 3 },
          { start: 12, end: 13 },
        ],
        hunks: [
          {
            header: '@@ -1,4 +1,5 @@ export function alpha() {',
            oldStart: 1,
            oldCount: 4,
            newStart: 1,
            newCount: 5,
          },
          {
            header: '@@ -10,3 +11,4 @@ export function beta() {',
            oldStart: 10,
            oldCount: 3,
            newStart: 11,
            newCount: 4,
          },
        ],
      },
      {
        filePath: 'b/src/gamma.ts',
        binary: false,
        renameOnly: false,
        changedLineRanges: [{ start: 3, end: 3 }],
        hunks: [
          {
            header: '@@ -3,2 +3,2 @@ export const gamma = () => {',
            oldStart: 3,
            oldCount: 2,
            newStart: 3,
            newCount: 2,
          },
        ],
      },
    ]);
  });

  it('marks rename-only and binary sections without inventing changed ranges', () => {
    const diff = [
      'diff --git a/src/old-name.ts b/src/new-name.ts',
      'similarity index 100%',
      'rename from src/old-name.ts',
      'rename to src/new-name.ts',
      'diff --git a/assets/logo.png b/assets/logo.png',
      'new file mode 100644',
      'index 0000000..1234567',
      'Binary files /dev/null and b/assets/logo.png differ',
    ].join('\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/src/new-name.ts',
        binary: false,
        renameOnly: true,
        changedLineRanges: [],
        hunks: [],
      },
      {
        filePath: 'b/assets/logo.png',
        binary: true,
        renameOnly: false,
        changedLineRanges: [],
        hunks: [],
      },
    ]);
  });

  it('preserves brace-expanded destination paths from diff headers', () => {
    const diff = [
      'diff --git a/src/{old-name.ts => new-name.ts} b/src/{old-name.ts => new-name.ts}',
      'similarity index 100%',
      'rename from src/old-name.ts',
      'rename to src/new-name.ts',
    ].join('\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/src/{old-name.ts => new-name.ts}',
        binary: false,
        renameOnly: true,
        changedLineRanges: [],
        hunks: [],
      },
    ]);
  });

  it('preserves quoted destination paths from diff headers', () => {
    const diff = [
      'diff --git "a/file with spaces.ts" "b/file with spaces.ts"',
      'index 1111111..2222222 100644',
      '--- "a/file with spaces.ts"',
      '+++ "b/file with spaces.ts"',
      '@@ -1 +1 @@',
      '-export const before = true;',
      '+export const after = true;',
    ].join('\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/file with spaces.ts',
        binary: false,
        renameOnly: false,
        changedLineRanges: [{ start: 1, end: 1 }],
        hunks: [
          {
            header: '@@ -1 +1 @@',
            oldStart: 1,
            oldCount: 1,
            newStart: 1,
            newCount: 1,
          },
        ],
      },
    ]);
  });

  it('handles escaped quotes in quoted diff header paths', () => {
    const diff = [
      'diff --git "a/file \\\"x\\\".ts" "b/file \\\"x\\\".ts"',
      'index 1111111..2222222 100644',
      '--- "a/file \\\"x\\\".ts"',
      '+++ "b/file \\\"x\\\".ts"',
      '@@ -1 +1 @@',
      '-export const before = true;',
      '+export const after = true;',
    ].join('\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/file "x".ts',
        binary: false,
        renameOnly: false,
        changedLineRanges: [{ start: 1, end: 1 }],
        hunks: [
          {
            header: '@@ -1 +1 @@',
            oldStart: 1,
            oldCount: 1,
            newStart: 1,
            newCount: 1,
          },
        ],
      },
    ]);
  });

  it('parses CRLF diff input without losing hunk metadata', () => {
    const diff = [
      'diff --git a/src/windows.ts b/src/windows.ts',
      'index 1111111..2222222 100644',
      '--- a/src/windows.ts',
      '+++ b/src/windows.ts',
      '@@ -4,2 +4,3 @@ export const windows = true;',
      ' const keep = true;',
      '-return keep;',
      '+const next = keep && true;',
      '+return next;',
    ].join('\r\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/src/windows.ts',
        binary: false,
        renameOnly: false,
        changedLineRanges: [{ start: 5, end: 6 }],
        hunks: [
          {
            header: '@@ -4,2 +4,3 @@ export const windows = true;',
            oldStart: 4,
            oldCount: 2,
            newStart: 4,
            newCount: 3,
          },
        ],
      },
    ]);
  });

  it('does not create destination-side ranges for pure deletions', () => {
    const diff = [
      'diff --git a/src/remove-only.ts b/src/remove-only.ts',
      'index 5555555..6666666 100644',
      '--- a/src/remove-only.ts',
      '+++ b/src/remove-only.ts',
      '@@ -8,4 +8,1 @@ export function removeOnly() {',
      ' export function removeOnly() {',
      '-  obsoleteOne();',
      '-  obsoleteTwo();',
      '-  obsoleteThree();',
      ' }',
    ].join('\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/src/remove-only.ts',
        binary: false,
        renameOnly: false,
        changedLineRanges: [],
        hunks: [
          {
            header: '@@ -8,4 +8,1 @@ export function removeOnly() {',
            oldStart: 8,
            oldCount: 4,
            newStart: 8,
            newCount: 1,
          },
        ],
      },
    ]);
  });

  it('does not fabricate deleted-only fallback hunks for mixed hunks with shifted coordinates', () => {
    const diff = [
      'diff --git a/src/mixed.ts b/src/mixed.ts',
      'index 1212121..3434343 100644',
      '--- a/src/mixed.ts',
      '+++ b/src/mixed.ts',
      '@@ -20,3 +30,4 @@ export function mixed() {',
      '-  oldOne();',
      '+  newOne();',
      '+  newTwo();',
      '   stable();',
      ' }',
    ].join('\n');

    const parsed = parseDiffHunks(diff);

    expect(parsed).toEqual([
      {
        filePath: 'b/src/mixed.ts',
        binary: false,
        renameOnly: false,
        changedLineRanges: [{ start: 30, end: 31 }],
        hunks: [
          {
            header: '@@ -20,3 +30,4 @@ export function mixed() {',
            oldStart: 20,
            oldCount: 3,
            newStart: 30,
            newCount: 4,
          },
        ],
      },
    ]);
  });

  it('preserves brace-expanded renamed-and-modified headers in parsed diff output', () => {
    const diff = [
      'diff --git a/src/{old.ts => new.ts} b/src/{old.ts => new.ts}',
      'index 1111111..2222222 100644',
      '--- a/src/old.ts',
      '+++ b/src/new.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return before();',
      '+  return after();',
    ].join('\n');

    expect(parseDiffHunks(diff)).toEqual([
      {
        filePath: 'b/src/{old.ts => new.ts}',
        binary: false,
        renameOnly: false,
        changedLineRanges: [{ start: 10, end: 10 }],
        hunks: [
          {
            header: '@@ -10,1 +10,1 @@ export function handleRequest() {',
            oldStart: 10,
            oldCount: 1,
            newStart: 10,
            newCount: 1,
          },
        ],
      },
    ]);
  });
});
