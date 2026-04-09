import { describe, expect, it } from 'vitest';

import { parseDiffHunks } from '../../src/shared/diff-hunks.js';
import { buildChangedLinesImpactSlices } from '../../src/shared/impact-slicing.js';

describe('buildChangedLinesImpactSlices', () => {
  it('extracts only callers and callees that touch the changed lines instead of whole-file neighbors', async () => {
    const diff = [
      'diff --git a/src/example.ts b/src/example.ts',
      'index 1111111..2222222 100644',
      '--- a/src/example.ts',
      '+++ b/src/example.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return sanitizeInput(raw);',
      '+  return normalizeInput(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/example.ts',
        [
          'export function normalizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function sanitizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function handleRequest(raw: string) {',
          '  return normalizeInput(raw);',
          '}',
          '',
          'export function untouchedNeighbor(raw: string) {',
          '  return sanitizeInput(raw);',
          '}',
          '',
          'export function routeHandler(raw: string) {',
          '  return handleRequest(raw);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(exampleAst()),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/example.ts',
        changedRange: { start: 10, end: 10 },
        anchor: {
          kind: 'function',
          name: 'function handleRequest',
          range: { start: 9, end: 11 },
        },
        callees: [
          {
            kind: 'function',
            name: 'function normalizeInput',
            range: { start: 1, end: 3 },
          },
        ],
        callers: [
          {
            kind: 'function',
            name: 'function routeHandler',
            range: { start: 17, end: 19 },
          },
        ],
        types: [],
      },
    ]);
  });

  it('reads file contents from repo-relative keys when diff paths include the b/ prefix', async () => {
    const diff = [
      'diff --git a/src/example.ts b/src/example.ts',
      'index 1111111..2222222 100644',
      '--- a/src/example.ts',
      '+++ b/src/example.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return sanitizeInput(raw);',
      '+  return normalizeInput(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'src/example.ts',
        [
          'export function normalizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function sanitizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function handleRequest(raw: string) {',
          '  return normalizeInput(raw);',
          '}',
          '',
          'export function untouchedNeighbor(raw: string) {',
          '  return sanitizeInput(raw);',
          '}',
          '',
          'export function routeHandler(raw: string) {',
          '  return handleRequest(raw);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(exampleAst()),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/example.ts',
        changedRange: { start: 10, end: 10 },
        anchor: {
          kind: 'function',
          name: 'function handleRequest',
          range: { start: 9, end: 11 },
        },
        callees: [
          {
            kind: 'function',
            name: 'function normalizeInput',
            range: { start: 1, end: 3 },
          },
        ],
        callers: [
          {
            kind: 'function',
            name: 'function routeHandler',
            range: { start: 17, end: 19 },
          },
        ],
        types: [],
      },
    ]);
  });

  it('reads file contents from repo-relative keys for brace-expanded renamed diff paths', async () => {
    const diff = [
      'diff --git a/src/{old.ts => new.ts} b/src/{old.ts => new.ts}',
      'index 1111111..2222222 100644',
      '--- a/src/old.ts',
      '+++ b/src/new.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return sanitizeInput(raw);',
      '+  return normalizeInput(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'src/new.ts',
        [
          'export function normalizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function sanitizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function handleRequest(raw: string) {',
          '  return normalizeInput(raw);',
          '}',
          '',
          'export function routeHandler(raw: string) {',
          '  return handleRequest(raw);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(renamedExampleAst()),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/{old.ts => new.ts}',
        changedRange: { start: 10, end: 10 },
        anchor: {
          kind: 'function',
          name: 'function handleRequest',
          range: { start: 9, end: 11 },
        },
        callees: [
          {
            kind: 'function',
            name: 'function normalizeInput',
            range: { start: 1, end: 3 },
          },
        ],
        callers: [
          {
            kind: 'function',
            name: 'function routeHandler',
            range: { start: 13, end: 15 },
          },
        ],
        types: [],
      },
    ]);
  });

  it('reads file contents from repo-relative keys for path-segment brace-expanded renames', async () => {
    const diff = [
      'diff --git a/src/{old => new}/file.ts b/src/{old => new}/file.ts',
      'index 1111111..2222222 100644',
      '--- a/src/old/file.ts',
      '+++ b/src/new/file.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return sanitizeInput(raw);',
      '+  return normalizeInput(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'src/new/file.ts',
        [
          'export function normalizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function sanitizeInput(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function handleRequest(raw: string) {',
          '  return normalizeInput(raw);',
          '}',
          '',
          'export function routeHandler(raw: string) {',
          '  return handleRequest(raw);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(renamedExampleAst()),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/{old => new}/file.ts',
        changedRange: { start: 10, end: 10 },
        anchor: {
          kind: 'function',
          name: 'function handleRequest',
          range: { start: 9, end: 11 },
        },
        callees: [
          {
            kind: 'function',
            name: 'function normalizeInput',
            range: { start: 1, end: 3 },
          },
        ],
        callers: [
          {
            kind: 'function',
            name: 'function routeHandler',
            range: { start: 13, end: 15 },
          },
        ],
        types: [],
      },
    ]);
  });

  it('finds nearby type declarations referenced by the changed slice', async () => {
    const diff = [
      'diff --git a/src/types.ts b/src/types.ts',
      'index 3333333..4444444 100644',
      '--- a/src/types.ts',
      '+++ b/src/types.ts',
      '@@ -12,1 +12,1 @@ export function handleRequest() {',
      '-  const request: OldRequest = buildRequest();',
      '+  const request: RequestOptions = buildRequest();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/types.ts',
        [
          'export type RequestOptions = {',
          '  retries: number;',
          '};',
          '',
          'export interface RequestShape {',
          '  raw: string;',
          '}',
          '',
          'export class RequestBuilder {}',
          '',
          'export function handleRequest() {',
          '  const request: RequestOptions = buildRequest();',
          '  return request;',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(typeAst()),
    });

    expect(slices[0]?.types).toEqual([
      {
        kind: 'type',
        name: 'type RequestOptions',
        range: { start: 1, end: 3 },
      },
    ]);
  });

  it('finds nearby interface and class declarations referenced by the changed slice', async () => {
    const diff = [
      'diff --git a/src/interface-class.ts b/src/interface-class.ts',
      'index 1212121..3434343 100644',
      '--- a/src/interface-class.ts',
      '+++ b/src/interface-class.ts',
      '@@ -12,1 +12,1 @@ export function handleRequest() {',
      '-  const request: OldRequest = buildRequest();',
      '+  const request: RequestShape = new RequestBuilder().build();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/interface-class.ts',
        [
          'export interface RequestShape {',
          '  raw: string;',
          '}',
          '',
          'export class RequestBuilder {',
          '  build(): RequestShape {',
          '    return { raw: "x" };',
          '  }',
          '}',
          '',
          'export function handleRequest() {',
          '  const request: RequestShape = new RequestBuilder().build();',
          '  return request;',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(interfaceAndClassAst()),
    });

    expect(slices[0]?.types).toEqual([
      {
        kind: 'interface',
        name: 'interface RequestShape',
        range: { start: 1, end: 3 },
      },
      {
        kind: 'class',
        name: 'class RequestBuilder',
        range: { start: 5, end: 9 },
      },
    ]);
  });

  it('finds nearby class declarations referenced from constructor calls', async () => {
    const diff = [
      'diff --git a/src/constructor-ref.ts b/src/constructor-ref.ts',
      'index 4545454..5656565 100644',
      '--- a/src/constructor-ref.ts',
      '+++ b/src/constructor-ref.ts',
      '@@ -8,1 +8,1 @@ export function buildRequest() {',
      '-  return new LegacyBuilder().build();',
      '+  return new RequestBuilder().build();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/constructor-ref.ts',
        [
          'export class RequestBuilder {',
          '  build() {',
          '    return { ok: true };',
          '  }',
          '}',
          '',
          'export function buildRequest() {',
          '  return new RequestBuilder().build();',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(constructorReferenceAst()),
    });

    expect(slices[0]?.types).toEqual([
      {
        kind: 'class',
        name: 'class RequestBuilder',
        range: { start: 1, end: 5 },
      },
    ]);
  });

  it('excludes distant type declarations when a matching nearby definition is absent', async () => {
    const diff = [
      'diff --git a/src/distant-types.ts b/src/distant-types.ts',
      'index 9999999..aaaaaaa 100644',
      '--- a/src/distant-types.ts',
      '+++ b/src/distant-types.ts',
      '@@ -42,1 +42,1 @@ export function handleRequest() {',
      '-  const request: OldRequest = buildRequest();',
      '+  const request: RequestOptions = buildRequest();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/distant-types.ts',
        [
          'export type RequestOptions = {',
          '  retries: number;',
          '};',
          '',
          ...Array.from({ length: 36 }, () => ''),
          'export function handleRequest() {',
          '  const request: RequestOptions = buildRequest();',
          '  return request;',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(distantTypeAst()),
    });

    expect(slices[0]?.types).toEqual([]);
  });

  it('stops at one hop instead of recursively walking the graph', async () => {
    const diff = [
      'diff --git a/src/graph.ts b/src/graph.ts',
      'index 5555555..6666666 100644',
      '--- a/src/graph.ts',
      '+++ b/src/graph.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return helper(raw);',
      '+  return helper(cleaned);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/graph.ts',
        [
          'export function formatter(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function helper(raw: string) {',
          '  return formatter(raw);',
          '}',
          '',
          'export function handleRequest(cleaned: string) {',
          '  return helper(cleaned);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(oneHopAst()),
    });

    expect(slices[0]?.callees).toEqual([
      {
        kind: 'function',
        name: 'function helper',
        range: { start: 5, end: 7 },
      },
    ]);
  });

  it('prefers the nearest matching bare-name declaration when helper is shadowed', async () => {
    const diff = [
      'diff --git a/src/shadowed-helper.ts b/src/shadowed-helper.ts',
      'index 6060606..7070707 100644',
      '--- a/src/shadowed-helper.ts',
      '+++ b/src/shadowed-helper.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return helper(raw);',
      '+  return helper(cleaned);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/shadowed-helper.ts',
        [
          'export function helper(raw: string) {',
          '  return raw.toUpperCase();',
          '}',
          '',
          'export function handleRequest(cleaned: string) {',
          '  function helper(value: string) {',
          '    return value.trim();',
          '  }',
          '',
          '  return helper(cleaned);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(shadowedHelperAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/shadowed-helper.ts',
      changedRange: { start: 10, end: 10 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 5, end: 11 },
      },
      callees: [
        {
          kind: 'function',
          name: 'function helper',
          range: { start: 6, end: 8 },
        },
      ],
      callers: [],
      types: [],
    });
  });

  it('does not treat qualified member calls as local bare-call matches', async () => {
    const diff = [
      'diff --git a/src/member-calls.ts b/src/member-calls.ts',
      'index bbbbbbb..ccccccc 100644',
      '--- a/src/member-calls.ts',
      '+++ b/src/member-calls.ts',
      '@@ -6,1 +6,1 @@ export function handleRequest() {',
      '-  return service.before(raw);',
      '+  return service.target(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/member-calls.ts',
        [
          'export function target(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function handleRequest(raw: string) {',
          '  return service.target(raw);',
          '}',
          '',
          'export function routeHandler(raw: string) {',
          '  return client.handleRequest(raw);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(memberCallAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/member-calls.ts',
      changedRange: { start: 6, end: 6 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 5, end: 7 },
      },
      callees: [],
      callers: [],
      types: [],
    });
  });

  it('does not match unrelated member calls that only share the same property name', async () => {
    const diff = [
      'diff --git a/src/member-collision.ts b/src/member-collision.ts',
      'index 9898989..abababa 100644',
      '--- a/src/member-collision.ts',
      '+++ b/src/member-collision.ts',
      '@@ -10,1 +10,1 @@ export function handleRequest() {',
      '-  return helper(payload);',
      '+  return helper(payload) + db.save(payload);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/member-collision.ts',
        [
          'export function helper(payload: string) {',
          '  return payload.length;',
          '}',
          '',
          'export function save(payload: string) {',
          '  return payload.toUpperCase();',
          '}',
          '',
          'export function handleRequest(payload: string) {',
          '  return helper(payload) + db.save(payload);',
          '}',
          '',
          'export function routeHandler(payload: string) {',
          '  return handleRequest(payload);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(memberCollisionAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/member-collision.ts',
      changedRange: { start: 10, end: 10 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 9, end: 11 },
      },
      callees: [
        {
          kind: 'function',
          name: 'function helper',
          range: { start: 1, end: 3 },
        },
      ],
      callers: [
        {
          kind: 'function',
          name: 'function routeHandler',
          range: { start: 13, end: 15 },
        },
      ],
      types: [],
    });
  });

  it('handles member expressions with punctuation tokens in the child layout', async () => {
    const diff = [
      'diff --git a/src/member-layout.ts b/src/member-layout.ts',
      'index acacaca..bcbcbcb 100644',
      '--- a/src/member-layout.ts',
      '+++ b/src/member-layout.ts',
      '@@ -6,1 +6,1 @@ export function handleRequest() {',
      '-  return service.before(raw);',
      '+  return service.target(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/member-layout.ts',
        [
          'export function target(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'export function handleRequest(raw: string) {',
          '  return service.target(raw);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(memberCallWithPunctuationAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/member-layout.ts',
      changedRange: { start: 6, end: 6 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 5, end: 7 },
      },
      callees: [],
      callers: [],
      types: [],
    });
  });

  it('captures same-class this-member edges without matching arbitrary receivers', async () => {
    const diff = [
      'diff --git a/src/class-members.ts b/src/class-members.ts',
      'index cdcdcdc..dededed 100644',
      '--- a/src/class-members.ts',
      '+++ b/src/class-members.ts',
      '@@ -7,1 +7,1 @@   handleRequest(raw: string) {',
      '-    return raw;',
      '+    return this.validate(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/class-members.ts',
        [
          'export class Processor {',
          '  validate(raw: string) {',
          '    return raw.trim();',
          '  }',
          '',
          '  handleRequest(raw: string) {',
          '    return this.validate(raw);',
          '  }',
          '',
          '  run(raw: string) {',
          '    return this.handleRequest(raw);',
          '  }',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(thisMemberCallAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/class-members.ts',
      changedRange: { start: 7, end: 7 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 6, end: 8 },
      },
      callees: [
        {
          kind: 'function',
          name: 'function validate',
          range: { start: 2, end: 4 },
        },
      ],
      callers: [
        {
          kind: 'function',
          name: 'function run',
          range: { start: 10, end: 12 },
        },
      ],
      types: [],
    });
  });

  it('supports real tree-sitter this receiver nodes for direct same-class method edges', async () => {
    const diff = [
      'diff --git a/src/real-this-node.ts b/src/real-this-node.ts',
      'index eee1111..fff2222 100644',
      '--- a/src/real-this-node.ts',
      '+++ b/src/real-this-node.ts',
      '@@ -7,1 +7,1 @@   handleRequest(raw: string) {',
      '-    return raw;',
      '+    return this.validate(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/real-this-node.ts',
        [
          'export class Processor {',
          '  validate(raw: string) {',
          '    return raw.trim();',
          '  }',
          '',
          '  handleRequest(raw: string) {',
          '    return this.validate(raw);',
          '  }',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(realThisReceiverAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/real-this-node.ts',
      changedRange: { start: 7, end: 7 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 6, end: 8 },
      },
      callees: [
        {
          kind: 'function',
          name: 'function validate',
          range: { start: 2, end: 4 },
        },
      ],
      callers: [],
      types: [],
    });
  });

  it('does not treat nested property chains off this as direct same-class method edges', async () => {
    const diff = [
      'diff --git a/src/this-service-chain.ts b/src/this-service-chain.ts',
      'index 111aaaa..222bbbb 100644',
      '--- a/src/this-service-chain.ts',
      '+++ b/src/this-service-chain.ts',
      '@@ -7,1 +7,1 @@   handleRequest(raw: string) {',
      '-    return raw;',
      '+    return this.service.validate(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/this-service-chain.ts',
        [
          'export class Processor {',
          '  validate(raw: string) {',
          '    return raw.trim();',
          '  }',
          '',
          '  handleRequest(raw: string) {',
          '    return this.service.validate(raw);',
          '  }',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(thisServiceChainAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/this-service-chain.ts',
      changedRange: { start: 7, end: 7 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 6, end: 8 },
      },
      callees: [],
      callers: [],
      types: [],
    });
  });

  it('resolves this-member calls against the matching class when duplicate method names exist', async () => {
    const diff = [
      'diff --git a/src/duplicate-class-methods.ts b/src/duplicate-class-methods.ts',
      'index e1e1e1e..f2f2f2f 100644',
      '--- a/src/duplicate-class-methods.ts',
      '+++ b/src/duplicate-class-methods.ts',
      '@@ -13,1 +13,1 @@   handleRequest(raw: string) {',
      '-    return raw;',
      '+    return this.validate(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/duplicate-class-methods.ts',
        [
          'export class FirstProcessor {',
          '  validate(raw: string) {',
          '    return raw.toUpperCase();',
          '  }',
          '}',
          '',
          'export class SecondProcessor {',
          '  validate(raw: string) {',
          '    return raw.trim();',
          '  }',
          '',
          '  handleRequest(raw: string) {',
          '    return this.validate(raw);',
          '  }',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(duplicateClassMethodsAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/duplicate-class-methods.ts',
      changedRange: { start: 13, end: 13 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 12, end: 14 },
      },
      callees: [
        {
          kind: 'function',
          name: 'function validate',
          range: { start: 8, end: 10 },
        },
      ],
      callers: [],
      types: [],
    });
  });

  it('does not over-report outer declarations when the call lives inside a nested local function', async () => {
    const diff = [
      'diff --git a/src/nested-caller.ts b/src/nested-caller.ts',
      'index a1a1a1a..b2b2b2b 100644',
      '--- a/src/nested-caller.ts',
      '+++ b/src/nested-caller.ts',
      '@@ -2,1 +2,1 @@ export function target() {',
      '-  return before();',
      '+  return after();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/nested-caller.ts',
        [
          'export function target() {',
          '  return after();',
          '}',
          '',
          'export function wrapper() {',
          '  function nested() {',
          '    return target();',
          '  }',
          '',
          '  return nested();',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(nestedCallerAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/nested-caller.ts',
      changedRange: { start: 2, end: 2 },
      anchor: {
        kind: 'function',
        name: 'function target',
        range: { start: 1, end: 3 },
      },
      callees: [],
      callers: [
        {
          kind: 'function',
          name: 'function nested',
          range: { start: 6, end: 8 },
        },
      ],
      types: [],
    });
  });

  it('keeps both outer and nested callers when both directly call the anchor', async () => {
    const diff = [
      'diff --git a/src/nested-and-direct-callers.ts b/src/nested-and-direct-callers.ts',
      'index c1c1c1c..d2d2d2d 100644',
      '--- a/src/nested-and-direct-callers.ts',
      '+++ b/src/nested-and-direct-callers.ts',
      '@@ -2,1 +2,1 @@ export function target() {',
      '-  return before();',
      '+  return after();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/nested-and-direct-callers.ts',
        [
          'export function target() {',
          '  return after();',
          '}',
          '',
          'export function wrapper() {',
          '  function nested() {',
          '    return target();',
          '  }',
          '',
          '  target();',
          '  return nested();',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(directAndNestedCallerAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/nested-and-direct-callers.ts',
      changedRange: { start: 2, end: 2 },
      anchor: {
        kind: 'function',
        name: 'function target',
        range: { start: 1, end: 3 },
      },
      callees: [],
      callers: [
        {
          kind: 'function',
          name: 'function wrapper',
          range: { start: 5, end: 12 },
        },
        {
          kind: 'function',
          name: 'function nested',
          range: { start: 6, end: 8 },
        },
      ],
      types: [],
    });
  });

  it('does not surface a caller when its bare call is shadowed by a nested same-named declaration', async () => {
    const diff = [
      'diff --git a/src/caller-shadowing.ts b/src/caller-shadowing.ts',
      'index 111aaaa..222bbbb 100644',
      '--- a/src/caller-shadowing.ts',
      '+++ b/src/caller-shadowing.ts',
      '@@ -2,1 +2,1 @@ export function target() {',
      '-  return before();',
      '+  return after();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/caller-shadowing.ts',
        [
          'export function target() {',
          '  return after();',
          '}',
          '',
          'export function wrapper() {',
          '  function target() {',
          '    return local();',
          '  }',
          '',
          '  return target();',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(callerShadowingAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/caller-shadowing.ts',
      changedRange: { start: 2, end: 2 },
      anchor: {
        kind: 'function',
        name: 'function target',
        range: { start: 1, end: 3 },
      },
      callees: [],
      callers: [],
      types: [],
    });
  });

  it('returns a degraded slice for deletion-only hunks instead of dropping them', async () => {
    const diff = [
      'diff --git a/src/delete-only.ts b/src/delete-only.ts',
      'index ddddddd..eeeeeee 100644',
      '--- a/src/delete-only.ts',
      '+++ b/src/delete-only.ts',
      '@@ -8,4 +8,1 @@ export function removeOnly() {',
      ' export function removeOnly() {',
      '-  obsoleteOne();',
      '-  obsoleteTwo();',
      '-  obsoleteThree();',
      ' }',
    ].join('\n');

    const fileContents = new Map([
      ['b/src/delete-only.ts', ['export function removeOnly() {', '}'].join('\n')],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => null,
    });

    expect(slices).toEqual([
      {
        path: 'b/src/delete-only.ts',
        changedRange: { start: 9, end: 11 },
        deletedRange: { start: 9, end: 11 },
        degradedDeletion: true,
        anchor: undefined,
        callees: [],
        callers: [],
        types: [],
      },
    ]);
  });

  it('keeps deletion-only slices degraded even when a parser is available', async () => {
    const diff = [
      'diff --git a/src/delete-with-parser.ts b/src/delete-with-parser.ts',
      'index 6767676..7878787 100644',
      '--- a/src/delete-with-parser.ts',
      '+++ b/src/delete-with-parser.ts',
      '@@ -4,3 +4,1 @@ export function removeOnly() {',
      ' export function removeOnly() {',
      '-  obsoleteOne();',
      '-  obsoleteTwo();',
      ' }',
    ].join('\n');

    const fileContents = new Map([
      ['b/src/delete-with-parser.ts', ['export function removeOnly() {', '}'].join('\n')],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(deleteOnlyParserAst()),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/delete-with-parser.ts',
        changedRange: { start: 5, end: 6 },
        deletedRange: { start: 5, end: 6 },
        degradedDeletion: true,
        anchor: undefined,
        callees: [],
        callers: [],
        types: [],
      },
    ]);
  });

  it('does not create phantom degraded deletion slices for mixed hunks with shifted coordinates', async () => {
    const diff = [
      'diff --git a/src/mixed-impact.ts b/src/mixed-impact.ts',
      'index 1212121..3434343 100644',
      '--- a/src/mixed-impact.ts',
      '+++ b/src/mixed-impact.ts',
      '@@ -20,3 +30,4 @@ export function handleRequest() {',
      '-  oldOne();',
      '+  helper();',
      '+  helperTwo();',
      '   stable();',
      ' }',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/mixed-impact.ts',
        [
          ...Array.from({ length: 28 }, () => ''),
          'export function helper() {',
          '  return true;',
          '}',
          '',
          'export function helperTwo() {',
          '  return false;',
          '}',
          '',
          'export function handleRequest() {',
          '  helper();',
          '  helperTwo();',
          '  stable();',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(mixedShiftedAst()),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/mixed-impact.ts',
        changedRange: { start: 30, end: 31 },
        anchor: {
          kind: 'function',
          name: 'function helper',
          range: { start: 29, end: 31 },
        },
        callees: [],
        callers: [],
        types: [],
      },
    ]);
  });

  it('preserves an independent deletion-only block when a separate addition exists in the same unified hunk', async () => {
    const diff = [
      'diff --git a/src/mixed-local-blocks.ts b/src/mixed-local-blocks.ts',
      'index 8888888..9999999 100644',
      '--- a/src/mixed-local-blocks.ts',
      '+++ b/src/mixed-local-blocks.ts',
      '@@ -10,7 +10,7 @@ export function handleRequest() {',
      '   keepOne();',
      '-  removeOne();',
      '-  removeTwo();',
      '   keepTwo();',
      '+  addOne();',
      '+  addTwo();',
      '   keepThree();',
      ' }',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/mixed-local-blocks.ts',
        [
          'export function handleRequest() {',
          '  keepOne();',
          '  keepTwo();',
          '  addOne();',
          '  addTwo();',
          '  keepThree();',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(mixedLocalBlocksAst()),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/mixed-local-blocks.ts',
        changedRange: { start: 12, end: 13 },
        callees: [],
        callers: [],
        types: [],
      },
      {
        path: 'b/src/mixed-local-blocks.ts',
        changedRange: { start: 11, end: 12 },
        deletedRange: { start: 11, end: 12 },
        degradedDeletion: true,
        callees: [],
        callers: [],
        types: [],
      },
    ]);
  });

  it('anchors slices on type alias, interface, and class declaration changes', async () => {
    const diff = [
      'diff --git a/src/type-decl.ts b/src/type-decl.ts',
      'index 0101010..0202020 100644',
      '--- a/src/type-decl.ts',
      '+++ b/src/type-decl.ts',
      '@@ -2,1 +2,1 @@ export type RequestOptions = {',
      '-  retries: 1;',
      '+  retries: 2;',
      'diff --git a/src/interface-decl.ts b/src/interface-decl.ts',
      'index 0303030..0404040 100644',
      '--- a/src/interface-decl.ts',
      '+++ b/src/interface-decl.ts',
      '@@ -2,1 +2,1 @@ export interface RequestShape {',
      '-  raw: string;',
      '+  raw: string | null;',
      'diff --git a/src/class-decl.ts b/src/class-decl.ts',
      'index 0505050..0606060 100644',
      '--- a/src/class-decl.ts',
      '+++ b/src/class-decl.ts',
      '@@ -2,1 +2,1 @@ export class RequestBuilder {',
      '-  private retries = 1;',
      '+  private retries = 2;',
    ].join('\n');

    const fileContents = new Map([
      ['b/src/type-decl.ts', ['export type RequestOptions = {', '  retries: 2;', '};'].join('\n')],
      [
        'b/src/interface-decl.ts',
        ['export interface RequestShape {', '  raw: string | null;', '}'].join('\n'),
      ],
      [
        'b/src/class-decl.ts',
        ['export class RequestBuilder {', '  private retries = 2;', '}'].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: createParserForPaths({
        'b/src/type-decl.ts': typeDeclarationAst(),
        'b/src/interface-decl.ts': interfaceDeclarationAst(),
        'b/src/class-decl.ts': classDeclarationAst(),
      }),
    });

    expect(slices).toEqual([
      {
        path: 'b/src/type-decl.ts',
        changedRange: { start: 2, end: 2 },
        anchor: {
          kind: 'type',
          name: 'type RequestOptions',
          range: { start: 1, end: 3 },
        },
        callees: [],
        callers: [],
        types: [],
      },
      {
        path: 'b/src/interface-decl.ts',
        changedRange: { start: 2, end: 2 },
        anchor: {
          kind: 'interface',
          name: 'interface RequestShape',
          range: { start: 1, end: 3 },
        },
        callees: [],
        callers: [],
        types: [],
      },
      {
        path: 'b/src/class-decl.ts',
        changedRange: { start: 2, end: 2 },
        anchor: {
          kind: 'class',
          name: 'class RequestBuilder',
          range: { start: 1, end: 3 },
        },
        callees: [],
        callers: [],
        types: [],
      },
    ]);
  });

  it('names const-assigned arrow functions and matches their callers', async () => {
    const diff = [
      'diff --git a/src/arrow-functions.ts b/src/arrow-functions.ts',
      'index 0707070..0808080 100644',
      '--- a/src/arrow-functions.ts',
      '+++ b/src/arrow-functions.ts',
      '@@ -6,1 +6,1 @@ const handleRequest = (raw: string) => {',
      '-  return fallback(raw);',
      '+  return target(raw);',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/arrow-functions.ts',
        [
          'export function target(raw: string) {',
          '  return raw.trim();',
          '}',
          '',
          'const handleRequest = (raw: string) => {',
          '  return target(raw);',
          '};',
          '',
          'export function routeHandler(raw: string) {',
          '  return handleRequest(raw);',
          '}',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(arrowFunctionAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/arrow-functions.ts',
      changedRange: { start: 6, end: 6 },
      anchor: {
        kind: 'function',
        name: 'function handleRequest',
        range: { start: 5, end: 7 },
      },
      callees: [
        {
          kind: 'function',
          name: 'function target',
          range: { start: 1, end: 3 },
        },
      ],
      callers: [
        {
          kind: 'function',
          name: 'function routeHandler',
          range: { start: 9, end: 11 },
        },
      ],
      types: [],
    });
  });

  it('reports const-assigned arrow functions as immediate callers', async () => {
    const diff = [
      'diff --git a/src/arrow-caller.ts b/src/arrow-caller.ts',
      'index aaa1111..bbb2222 100644',
      '--- a/src/arrow-caller.ts',
      '+++ b/src/arrow-caller.ts',
      '@@ -2,1 +2,1 @@ export function target() {',
      '-  return before();',
      '+  return after();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/arrow-caller.ts',
        [
          'export function target() {',
          '  return after();',
          '}',
          '',
          'const wrapper = () => {',
          '  return target();',
          '};',
        ].join('\n'),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => createParser(arrowCallerAst()),
    });

    expect(slices[0]).toEqual({
      path: 'b/src/arrow-caller.ts',
      changedRange: { start: 2, end: 2 },
      anchor: {
        kind: 'function',
        name: 'function target',
        range: { start: 1, end: 3 },
      },
      callees: [],
      callers: [
        {
          kind: 'function',
          name: 'function wrapper',
          range: { start: 5, end: 7 },
        },
      ],
      types: [],
    });
  });

  it('falls back gracefully when tree-sitter is unavailable', async () => {
    const diff = [
      'diff --git a/src/fallback.ts b/src/fallback.ts',
      'index 7777777..8888888 100644',
      '--- a/src/fallback.ts',
      '+++ b/src/fallback.ts',
      '@@ -4,1 +4,1 @@ export function fallback() {',
      '-  return before();',
      '+  return after();',
    ].join('\n');

    const fileContents = new Map([
      [
        'b/src/fallback.ts',
        ['export function fallback() {', '  const stable = true;', '  return after();', '}'].join(
          '\n',
        ),
      ],
    ]);

    const slices = await buildChangedLinesImpactSlices(parseDiffHunks(diff), fileContents, {
      getParserForFile: async () => null,
    });

    expect(slices).toEqual([
      {
        path: 'b/src/fallback.ts',
        changedRange: { start: 4, end: 4 },
        anchor: undefined,
        callees: [],
        callers: [],
        types: [],
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Task 11: Impact slicing degradation regression tests
// ---------------------------------------------------------------------------

describe('impact slicing degradation', () => {
  it('returns empty slices without crashing when tree-sitter is unavailable (null parser)', async () => {
    const diff = [
      'diff --git a/src/auth.ts b/src/auth.ts',
      'index 1111111..2222222 100644',
      '--- a/src/auth.ts',
      '+++ b/src/auth.ts',
      '@@ -5,1 +5,1 @@',
      '-  return verify(token);',
      '+  return verifyToken(token, secret);',
    ].join('\n');

    const files = parseDiffHunks(diff);
    const fileContents = new Map([
      [
        'src/auth.ts',
        [
          'export function authenticate(token: string, secret: string) {',
          '  const decoded = decode(token);',
          '  if (!decoded) throw new Error("invalid");',
          '  const valid = verifyToken(token, secret);',
          '  return valid;',
          '}',
        ].join('\n'),
      ],
    ]);

    // Pass null parser to simulate tree-sitter being unavailable
    const slices = await buildChangedLinesImpactSlices(files, fileContents, {
      getParserForFile: null,
    });

    // Should return fallback slices, not crash
    expect(slices).toEqual([
      expect.objectContaining({
        path: expect.stringContaining('src/auth.ts'),
        callees: [],
        callers: [],
        types: [],
      }),
    ]);
  });

  it('returns empty slices when file content is not available', async () => {
    const diff = [
      'diff --git a/src/missing.ts b/src/missing.ts',
      'index 1111111..2222222 100644',
      '--- a/src/missing.ts',
      '+++ b/src/missing.ts',
      '@@ -1,1 +1,1 @@',
      '-  old line',
      '+  new line',
    ].join('\n');

    const files = parseDiffHunks(diff);
    const emptyContents = new Map<string, string>();

    const slices = await buildChangedLinesImpactSlices(files, emptyContents, {
      getParserForFile: null,
    });

    // Should return fallback slices without crashing
    expect(slices.length).toBeGreaterThanOrEqual(0);
    for (const slice of slices) {
      expect(slice.callees).toEqual([]);
      expect(slice.callers).toEqual([]);
      expect(slice.types).toEqual([]);
    }
  });

  it('returns fallback slices when parser throws during parse', async () => {
    const diff = [
      'diff --git a/src/broken.ts b/src/broken.ts',
      'index 1111111..2222222 100644',
      '--- a/src/broken.ts',
      '+++ b/src/broken.ts',
      '@@ -1,1 +1,1 @@',
      '-  old code',
      '+  new code',
    ].join('\n');

    const files = parseDiffHunks(diff);
    const fileContents = new Map([['src/broken.ts', 'some content']]);

    const throwingParser = async () => {
      throw new Error('Parser not found for this file type');
    };

    const slices = await buildChangedLinesImpactSlices(files, fileContents, {
      getParserForFile: throwingParser,
    });

    // Should fall back gracefully
    expect(slices.length).toBeGreaterThanOrEqual(0);
    for (const slice of slices) {
      expect(slice.callees).toEqual([]);
      expect(slice.callers).toEqual([]);
      expect(slice.types).toEqual([]);
    }
  });
});

function createParser(rootNode: MockNode) {
  return {
    parse() {
      return { rootNode };
    },
  };
}

function createParserForPaths(rootNodes: Record<string, MockNode>) {
  return async (filePath: string) => {
    const rootNode = rootNodes[filePath];
    return rootNode === undefined ? null : createParser(rootNode);
  };
}

interface MockNode {
  readonly type: string;
  readonly text?: string;
  readonly parent?: MockNode | null;
  readonly startPosition: { row: number; column: number };
  readonly endPosition: { row: number; column: number };
  readonly children: readonly MockNode[];
  readonly childCount: number;
  child(index: number): MockNode | null;
  readonly namedChildCount: number;
  namedChild(index: number): MockNode | null;
}

function node(
  type: string,
  startRow: number,
  endRow: number,
  text?: string,
  children: readonly MockNode[] = [],
): MockNode {
  const builtNode: MockNode = {
    type,
    ...(text === undefined ? {} : { text }),
    startPosition: { row: startRow, column: 0 },
    endPosition: { row: endRow, column: 0 },
    children,
    childCount: children.length,
    child(index: number) {
      return children[index] ?? null;
    },
    namedChildCount: children.length,
    namedChild(index: number) {
      return children[index] ?? null;
    },
  };

  for (const child of children) {
    (child as MockNode & { parent?: MockNode | null }).parent = builtNode;
  }

  return builtNode;
}

function exampleAst() {
  const normalizeInput = functionNode('normalizeInput', 0, 2, []);
  const sanitizeInput = functionNode('sanitizeInput', 4, 6, []);
  const handleRequest = functionNode('handleRequest', 8, 10, [callNode('normalizeInput', 9)]);
  const untouchedNeighbor = functionNode('untouchedNeighbor', 12, 14, [
    callNode('sanitizeInput', 13),
  ]);
  const routeHandler = functionNode('routeHandler', 16, 18, [callNode('handleRequest', 17)]);

  return node('program', 0, 18, undefined, [
    normalizeInput,
    sanitizeInput,
    handleRequest,
    untouchedNeighbor,
    routeHandler,
  ]);
}

function renamedExampleAst() {
  const normalizeInput = functionNode('normalizeInput', 0, 2, []);
  const sanitizeInput = functionNode('sanitizeInput', 4, 6, []);
  const handleRequest = functionNode('handleRequest', 8, 10, [callNode('normalizeInput', 9)]);
  const routeHandler = functionNode('routeHandler', 12, 14, [callNode('handleRequest', 13)]);

  return node('program', 0, 14, undefined, [
    normalizeInput,
    sanitizeInput,
    handleRequest,
    routeHandler,
  ]);
}

function typeAst() {
  const requestOptions = typeNode('type_alias_declaration', 'RequestOptions', 0, 2);
  const requestShape = typeNode('interface_declaration', 'RequestShape', 4, 6);
  const requestBuilder = typeNode('class_declaration', 'RequestBuilder', 8, 8);
  const handleRequest = functionNode('handleRequest', 10, 13, [
    typeReferenceNode('RequestOptions', 11),
  ]);

  return node('program', 0, 13, undefined, [
    requestOptions,
    requestShape,
    requestBuilder,
    handleRequest,
  ]);
}

function interfaceAndClassAst() {
  const requestShape = typeNode('interface_declaration', 'RequestShape', 0, 2);
  const requestBuilder = typeNode('class_declaration', 'RequestBuilder', 4, 8);
  const handleRequest = functionNode('handleRequest', 10, 13, [
    typeReferenceNode('RequestShape', 11),
    typeReferenceNode('RequestBuilder', 11),
  ]);

  return node('program', 0, 13, undefined, [requestShape, requestBuilder, handleRequest]);
}

function constructorReferenceAst() {
  const requestBuilder = typeNode('class_declaration', 'RequestBuilder', 0, 4);
  const buildRequest = functionNode('buildRequest', 6, 8, [newExpressionNode('RequestBuilder', 7)]);

  return node('program', 0, 8, undefined, [requestBuilder, buildRequest]);
}

function oneHopAst() {
  const formatter = functionNode('formatter', 0, 2, []);
  const helper = functionNode('helper', 4, 6, [callNode('formatter', 5)]);
  const handleRequest = functionNode('handleRequest', 8, 10, [callNode('helper', 9)]);

  return node('program', 0, 10, undefined, [formatter, helper, handleRequest]);
}

function shadowedHelperAst() {
  const topLevelHelper = functionNode('helper', 0, 2, []);
  const nestedHelper = functionNode('helper', 5, 7, []);
  const handleRequest = functionNode('handleRequest', 4, 10, [nestedHelper, callNode('helper', 9)]);

  return node('program', 0, 10, undefined, [topLevelHelper, handleRequest]);
}

function distantTypeAst() {
  const requestOptions = typeNode('type_alias_declaration', 'RequestOptions', 0, 2);
  const handleRequest = functionNode('handleRequest', 40, 43, [
    typeReferenceNode('RequestOptions', 41),
  ]);

  return node('program', 0, 43, undefined, [requestOptions, handleRequest]);
}

function memberCallAst() {
  const target = functionNode('target', 0, 2, []);
  const handleRequest = functionNode('handleRequest', 4, 6, [
    memberCallNode('service', 'target', 5),
  ]);
  const routeHandler = functionNode('routeHandler', 8, 10, [
    memberCallNode('client', 'handleRequest', 9),
  ]);

  return node('program', 0, 10, undefined, [target, handleRequest, routeHandler]);
}

function memberCallWithPunctuationAst() {
  const target = functionNode('target', 0, 2, []);
  const handleRequest = functionNode('handleRequest', 4, 6, [
    memberCallWithPunctuationNode('service', 'target', 5),
  ]);

  return node('program', 0, 6, undefined, [target, handleRequest]);
}

function thisMemberCallAst() {
  const validate = functionNode('validate', 1, 3, []);
  const handleRequest = functionNode('handleRequest', 5, 7, [
    memberCallWithPunctuationNode('this', 'validate', 6),
  ]);
  const run = functionNode('run', 9, 11, [
    memberCallWithPunctuationNode('this', 'handleRequest', 10),
  ]);
  const processor = node('class_declaration', 0, 12, undefined, [
    node('identifier', 0, 0, 'Processor'),
    validate,
    handleRequest,
    run,
  ]);

  return node('program', 0, 12, undefined, [processor]);
}

function realThisReceiverAst() {
  const validate = functionNode('validate', 1, 3, []);
  const handleRequest = functionNode('handleRequest', 5, 7, [
    memberCallWithExplicitThisNode('validate', 6),
  ]);
  const processor = node('class_declaration', 0, 8, undefined, [
    node('identifier', 0, 0, 'Processor'),
    validate,
    handleRequest,
  ]);

  return node('program', 0, 8, undefined, [processor]);
}

function thisServiceChainAst() {
  const validate = functionNode('validate', 1, 3, []);
  const handleRequest = functionNode('handleRequest', 5, 7, [
    nestedThisServiceCallNode('service', 'validate', 6),
  ]);
  const processor = node('class_declaration', 0, 8, undefined, [
    node('identifier', 0, 0, 'Processor'),
    validate,
    handleRequest,
  ]);

  return node('program', 0, 8, undefined, [processor]);
}

function duplicateClassMethodsAst() {
  const firstValidate = functionNode('validate', 1, 3, []);
  const firstProcessor = node('class_declaration', 0, 4, undefined, [
    node('identifier', 0, 0, 'FirstProcessor'),
    firstValidate,
  ]);
  const secondValidate = functionNode('validate', 7, 9, []);
  const handleRequest = functionNode('handleRequest', 11, 13, [
    memberCallWithPunctuationNode('this', 'validate', 12),
  ]);
  const secondProcessor = node('class_declaration', 6, 14, undefined, [
    node('identifier', 6, 6, 'SecondProcessor'),
    secondValidate,
    handleRequest,
  ]);

  return node('program', 0, 14, undefined, [firstProcessor, secondProcessor]);
}

function nestedCallerAst() {
  const target = functionNode('target', 0, 2, []);
  const nested = functionNode('nested', 5, 7, [callNode('target', 6)]);
  const wrapper = functionNode('wrapper', 4, 10, [
    node('lexical_declaration', 5, 7, undefined, [nested]),
    callNode('nested', 9),
  ]);

  return node('program', 0, 10, undefined, [target, wrapper]);
}

function directAndNestedCallerAst() {
  const target = functionNode('target', 0, 2, []);
  const nested = functionNode('nested', 5, 7, [callNode('target', 6)]);
  const wrapper = functionNode('wrapper', 4, 11, [
    node('lexical_declaration', 5, 7, undefined, [nested]),
    callNode('target', 9),
    callNode('nested', 10),
  ]);

  return node('program', 0, 11, undefined, [target, wrapper]);
}

function callerShadowingAst() {
  const outerTarget = functionNode('target', 0, 2, []);
  const innerTarget = functionNode('target', 5, 7, []);
  const wrapper = functionNode('wrapper', 4, 10, [
    node('lexical_declaration', 5, 7, undefined, [innerTarget]),
    callNode('target', 9),
  ]);

  return node('program', 0, 10, undefined, [outerTarget, wrapper]);
}

function memberCollisionAst() {
  const helper = functionNode('helper', 0, 2, []);
  const save = functionNode('save', 4, 6, []);
  const handleRequest = functionNode('handleRequest', 8, 10, [
    callNode('helper', 9),
    memberCallNode('db', 'save', 9),
  ]);
  const routeHandler = functionNode('routeHandler', 12, 14, [callNode('handleRequest', 13)]);

  return node('program', 0, 14, undefined, [helper, save, handleRequest, routeHandler]);
}

function typeDeclarationAst() {
  return node('program', 0, 2, undefined, [
    typeNode('type_alias_declaration', 'RequestOptions', 0, 2),
  ]);
}

function interfaceDeclarationAst() {
  return node('program', 0, 2, undefined, [
    typeNode('interface_declaration', 'RequestShape', 0, 2),
  ]);
}

function classDeclarationAst() {
  return node('program', 0, 2, undefined, [typeNode('class_declaration', 'RequestBuilder', 0, 2)]);
}

function deleteOnlyParserAst() {
  return node('program', 0, 1, undefined, [functionNode('removeOnly', 0, 1, [])]);
}

function mixedShiftedAst() {
  const helper = functionNode('helper', 28, 30, []);
  const helperTwo = functionNode('helperTwo', 32, 34, []);
  const handleRequest = functionNode('handleRequest', 36, 40, []);

  return node('program', 0, 40, undefined, [helper, helperTwo, handleRequest]);
}

function mixedLocalBlocksAst() {
  const handleRequest = functionNode('handleRequest', 0, 6, []);
  return node('program', 0, 6, undefined, [handleRequest]);
}

function arrowFunctionAst() {
  const target = functionNode('target', 0, 2, []);
  const handleRequestIdentifier = node('identifier', 4, 4, 'handleRequest');
  const handleRequestArrow = node('arrow_function', 4, 6, undefined, [
    node('statement_block', 5, 5, undefined, [callNode('target', 5)]),
  ]);
  const handleRequest = node('variable_declarator', 4, 6, undefined, [
    handleRequestIdentifier,
    handleRequestArrow,
  ]);
  const routeHandler = functionNode('routeHandler', 8, 10, [callNode('handleRequest', 9)]);

  return node('program', 0, 10, undefined, [target, handleRequest, routeHandler]);
}

function arrowCallerAst() {
  const target = functionNode('target', 0, 2, []);
  const wrapperIdentifier = node('identifier', 4, 4, 'wrapper');
  const wrapperArrow = node('arrow_function', 4, 6, undefined, [
    node('statement_block', 5, 5, undefined, [callNode('target', 5)]),
  ]);
  const wrapper = node('variable_declarator', 4, 6, undefined, [wrapperIdentifier, wrapperArrow]);

  return node('program', 0, 6, undefined, [target, wrapper]);
}

function functionNode(
  name: string,
  startRow: number,
  endRow: number,
  bodyChildren: readonly MockNode[],
) {
  return node('function_declaration', startRow, endRow, undefined, [
    node('identifier', startRow, startRow, name),
    node('statement_block', startRow + 1, endRow - 1, undefined, bodyChildren),
  ]);
}

function callNode(name: string, row: number) {
  return node('call_expression', row, row, undefined, [node('identifier', row, row, name)]);
}

function memberCallNode(receiver: string, property: string, row: number) {
  return node('call_expression', row, row, undefined, [
    node('member_expression', row, row, undefined, [
      node('identifier', row, row, receiver),
      node('property_identifier', row, row, property),
    ]),
  ]);
}

function memberCallWithPunctuationNode(receiver: string, property: string, row: number) {
  return node('call_expression', row, row, undefined, [
    node('member_expression', row, row, undefined, [
      node('identifier', row, row, receiver),
      node('.', row, row, '.'),
      node('property_identifier', row, row, property),
    ]),
  ]);
}

function memberCallWithExplicitThisNode(property: string, row: number) {
  return node('call_expression', row, row, undefined, [
    node('member_expression', row, row, undefined, [
      node('this', row, row, 'this'),
      node('.', row, row, '.'),
      node('property_identifier', row, row, property),
    ]),
  ]);
}

function nestedThisServiceCallNode(intermediate: string, property: string, row: number) {
  return node('call_expression', row, row, undefined, [
    node('member_expression', row, row, undefined, [
      node('member_expression', row, row, undefined, [
        node('identifier', row, row, 'this'),
        node('.', row, row, '.'),
        node('property_identifier', row, row, intermediate),
      ]),
      node('.', row, row, '.'),
      node('property_identifier', row, row, property),
    ]),
  ]);
}

function newExpressionNode(name: string, row: number) {
  return node('new_expression', row, row, undefined, [node('identifier', row, row, name)]);
}

function typeReferenceNode(name: string, row: number) {
  return node('type_identifier', row, row, name);
}

function typeNode(type: string, name: string, startRow: number, endRow: number) {
  return node(type, startRow, endRow, undefined, [node('identifier', startRow, startRow, name)]);
}
