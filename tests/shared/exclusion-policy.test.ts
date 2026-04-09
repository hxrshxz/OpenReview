import { describe, expect, it } from 'vitest';

import { decideExclusionPolicy } from '../../src/shared/exclusion-policy.js';

describe('decideExclusionPolicy', () => {
  it('excludes existing lock, media, and generated path patterns', () => {
    for (const filePath of [
      'package-lock.json',
      'assets/logo.png',
      'src/generated/client.generated.ts',
      'src/protos/service.pb.ts',
    ]) {
      expect(decideExclusionPolicy({ filePath })).toEqual(
        expect.objectContaining({
          include: false,
          reason: 'path-pattern',
          confidence: 'high',
        }),
      );
    }
  });

  it('excludes common vendored and generated artifacts by path', () => {
    for (const filePath of [
      'vendor/react/index.js',
      'third_party/zlib/inflate.c',
      '.next/static/chunks/app.js',
      'dist/assets/app.js',
    ]) {
      expect(decideExclusionPolicy({ filePath })).toEqual(
        expect.objectContaining({
          include: false,
          reason: 'path-pattern',
          confidence: 'high',
        }),
      );
    }
  });

  it('maps linguist-generated and linguist-vendored attributes to exclusions', () => {
    expect(
      decideExclusionPolicy({
        filePath: 'src/graphql/types.ts',
        gitAttributes: { linguistGenerated: true },
      }),
    ).toEqual(
      expect.objectContaining({
        include: false,
        reason: 'gitattributes-generated',
        confidence: 'high',
      }),
    );

    expect(
      decideExclusionPolicy({
        filePath: 'src/runtime.js',
        gitAttributes: { linguistVendored: true },
      }),
    ).toEqual(
      expect.objectContaining({
        include: false,
        reason: 'gitattributes-vendored',
        confidence: 'high',
      }),
    );
  });

  it('uses content heuristics and binary hints when path rules miss', () => {
    expect(
      decideExclusionPolicy({
        filePath: 'src/github/client.ts',
        contentSnippet:
          '/* This file was automatically generated. DO NOT EDIT. */\nexport const client = 1;\n',
      }),
    ).toEqual(
      expect.objectContaining({
        include: false,
        reason: 'generated-content',
        confidence: 'medium',
      }),
    );

    expect(
      decideExclusionPolicy({
        filePath: 'src/web/runtime.js',
        contentSnippet: `const bundle="${'abc123'.repeat(300)}";function boot(){return bundle.length;}boot();`,
      }),
    ).toEqual(
      expect.objectContaining({
        include: false,
        reason: 'minified-content',
        confidence: 'medium',
      }),
    );

    expect(
      decideExclusionPolicy({
        filePath: 'src/data/payload.bin',
        binaryHint: true,
      }),
    ).toEqual(
      expect.objectContaining({
        include: false,
        reason: 'binary-content',
        confidence: 'high',
      }),
    );
  });

  it('keeps normal source files reviewable', () => {
    expect(
      decideExclusionPolicy({
        filePath: 'src/github/webhook-handler.ts',
        contentSnippet:
          'export function verifySignature(signature: string, rawBody: string) {\n  return signature === rawBody;\n}\n',
      }),
    ).toEqual(
      expect.objectContaining({
        include: true,
        reason: 'included',
        confidence: 'high',
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Task 11: Exclusion policy false-positive guardrails
// ---------------------------------------------------------------------------

describe('exclusion policy false-positive guardrails', () => {
  it('does not false-positive on common source files with "generated" in the path', () => {
    const decision = decideExclusionPolicy({
      filePath: 'src/code-generator/main.ts',
      contentSnippet: 'export function generateCode() { return "hello"; }\n',
    });
    expect(decision.include).toBe(true);
  });

  it('does not false-positive on .ts files with "build" in the name', () => {
    const decision = decideExclusionPolicy({
      filePath: 'src/build-utils.ts',
      contentSnippet: 'export function getBuildConfig() { return {}; }\n',
    });
    expect(decision.include).toBe(true);
  });

  it('does not false-positive on regular JavaScript files', () => {
    const decision = decideExclusionPolicy({
      filePath: 'src/auth/login.js',
      contentSnippet: 'module.exports = { login() { return true; } };\n',
    });
    expect(decision.include).toBe(true);
  });

  it('does not false-positive on Python files', () => {
    const decision = decideExclusionPolicy({
      filePath: 'src/utils/helpers.py',
      contentSnippet: 'def helper():\n    return True\n',
    });
    expect(decision.include).toBe(true);
  });

  it('does not false-positive on README files', () => {
    const decision = decideExclusionPolicy({
      filePath: 'README.md',
      contentSnippet: '# My Project\n\nThis is a project description.\n',
    });
    expect(decision.include).toBe(true);
  });

  it('does not false-positive on test files', () => {
    const decision = decideExclusionPolicy({
      filePath: 'tests/auth/login.test.ts',
      contentSnippet: 'describe("login", () => { it("works", () => {}); });\n',
    });
    expect(decision.include).toBe(true);
  });

  it('does not false-positive on config files with normal content', () => {
    const decision = decideExclusionPolicy({
      filePath: 'tsconfig.json',
      contentSnippet: '{ "compilerOptions": { "strict": true } }\n',
    });
    expect(decision.include).toBe(true);
  });

  it('does not false-positive on Dockerfile', () => {
    const decision = decideExclusionPolicy({
      filePath: 'Dockerfile',
      contentSnippet: 'FROM node:20\nWORKDIR /app\nCOPY . .\n',
    });
    expect(decision.include).toBe(true);
  });

  it('correctly excludes files that are genuinely generated', () => {
    const decision = decideExclusionPolicy({
      filePath: 'src/api/client.generated.ts',
      contentSnippet: '// Auto-generated — do not edit\nexport const api = {};\n',
    });
    expect(decision.include).toBe(false);
  });

  it('correctly excludes lock files', () => {
    for (const lockFile of ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']) {
      const decision = decideExclusionPolicy({ filePath: lockFile });
      expect(decision.include).toBe(false);
    }
  });

  it('handles missing .gitattributes gracefully with default heuristics', () => {
    // No gitAttributes provided — should use path/content heuristics only
    const normalFile = decideExclusionPolicy({
      filePath: 'src/important-code.ts',
      contentSnippet: 'export function main() { return "done"; }\n',
    });
    expect(normalFile.include).toBe(true);

    const generatedFile = decideExclusionPolicy({
      filePath: 'src/schema.generated.ts',
    });
    expect(generatedFile.include).toBe(false);
    expect(generatedFile.reason).toBe('path-pattern');
  });
});
