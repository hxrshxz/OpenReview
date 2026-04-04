import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export interface PlatformFixtureSnapshot {
  readonly github: {
    readonly checkRuns: Array<{ id: number; status: string; conclusion?: string }>;
    readonly issueComments: Array<{ id: number; body: string }>;
    readonly reviewComments: Array<{ id: number; body: string }>;
  };
  readonly providers: {
    readonly openrouterRequests: number;
    readonly openaiCompatibleRequests: number;
    readonly anthropicRequests: number;
  };
}

export interface PlatformFixtureServer {
  readonly port: number;
  close(): Promise<void>;
  reset(): void;
  snapshot(): PlatformFixtureSnapshot;
}

export async function startPlatformFixtureServer(port = 0): Promise<PlatformFixtureServer> {
  let checkRunId = 0;
  let issueCommentId = 0;
  let reviewCommentId = 0;
  const checkRuns: Array<{ id: number; status: string; conclusion?: string }> = [];
  const issueComments: Array<{ id: number; body: string }> = [];
  const reviewComments: Array<{ id: number; body: string }> = [];
  let openrouterRequests = 0;
  let openaiCompatibleRequests = 0;
  let anthropicRequests = 0;

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? `127.0.0.1:${resolvedPort}`}`);
    const pathname = url.pathname.startsWith('/github/') ? url.pathname.slice('/github'.length) : url.pathname;
    const method = request.method ?? 'GET';
    const body = await readBody(request);

    if (method === 'POST' && /^\/app\/installations\/\d+\/access_tokens$/.test(pathname)) {
      return sendJson(response, 201, {
        token: 'fixture-installation-token',
        permissions: {},
        repository_selection: 'selected',
      });
    }

    const pullMatch = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/.exec(pathname);
    if (pullMatch && method === 'GET') {
      if ((request.headers.accept ?? '').includes('application/vnd.github.v3.diff')) {
        return sendText(response, 200, [
          'diff --git a/src/github/webhook-handler.ts b/src/github/webhook-handler.ts',
          '--- a/src/github/webhook-handler.ts',
          '+++ b/src/github/webhook-handler.ts',
          '@@ -1,2 +1,4 @@',
          '- verify(signature)',
          '+ verifySignature(signature, rawBody)',
        ].join('\n'));
      }

      return sendJson(response, 200, {
        title: 'Fixture pull request',
        body: 'Fixture body',
        head: { sha: 'abc123def456' },
      });
    }

    const filesMatch = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/files$/.exec(pathname);
    if (filesMatch && method === 'GET') {
      return sendJson(response, 200, [
        {
          filename: 'src/github/webhook-handler.ts',
          additions: 4,
          deletions: 1,
        },
      ]);
    }

    const contentMatch = /^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/.exec(pathname);
    if (contentMatch && method === 'GET') {
      const requestedPath = decodeURIComponent(contentMatch[3] ?? '');
      const fixtureContent = getFixtureContent(requestedPath);
      if (!fixtureContent) {
        return sendJson(response, 404, {
          message: 'Not Found',
        });
      }

      return sendJson(response, 200, {
        type: 'file',
        encoding: 'base64',
        content: Buffer.from(fixtureContent, 'utf8').toString('base64'),
      });
    }

    const listCommentsMatch = /^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/comments$/.exec(pathname);
    if (listCommentsMatch && method === 'GET') {
      return sendJson(response, 200, issueComments);
    }

    if (listCommentsMatch && method === 'POST') {
      issueCommentId += 1;
      const parsed = JSON.parse(body || '{}') as { body?: string };
      const record = { id: issueCommentId, body: parsed.body ?? '' };
      issueComments.push(record);
      return sendJson(response, 201, record);
    }

    const updateCommentMatch = /^\/repos\/([^/]+)\/([^/]+)\/issues\/comments\/(\d+)$/.exec(pathname);
    if (updateCommentMatch && method === 'PATCH') {
      const parsed = JSON.parse(body || '{}') as { body?: string };
      const id = Number(updateCommentMatch[3]);
      const existing = issueComments.find((comment) => comment.id === id);
      if (existing) {
        existing.body = parsed.body ?? existing.body;
      }
      return sendJson(response, 200, { id, body: parsed.body ?? existing?.body ?? '' });
    }

    const createCheckRunMatch = /^\/repos\/([^/]+)\/([^/]+)\/check-runs$/.exec(pathname);
    if (createCheckRunMatch && method === 'POST') {
      checkRunId += 1;
      const parsed = JSON.parse(body || '{}') as { status?: string; conclusion?: string };
      const record = { id: checkRunId, status: parsed.status ?? 'unknown', ...(parsed.conclusion ? { conclusion: parsed.conclusion } : {}) };
      checkRuns.push(record);
      return sendJson(response, 201, record);
    }

    const updateCheckRunMatch = /^\/repos\/([^/]+)\/([^/]+)\/check-runs\/(\d+)$/.exec(pathname);
    if (updateCheckRunMatch && method === 'PATCH') {
      const parsed = JSON.parse(body || '{}') as { status?: string; conclusion?: string };
      const id = Number(updateCheckRunMatch[3]);
      const existing = checkRuns.find((checkRun) => checkRun.id === id);
      if (existing) {
        existing.status = parsed.status ?? existing.status;
        if (parsed.conclusion) {
          existing.conclusion = parsed.conclusion;
        }
      }
      return sendJson(response, 200, { id, status: parsed.status ?? existing?.status ?? 'unknown', conclusion: parsed.conclusion ?? existing?.conclusion });
    }

    const reviewCommentMatch = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/comments$/.exec(pathname);
    if (reviewCommentMatch && method === 'POST') {
      reviewCommentId += 1;
      const parsed = JSON.parse(body || '{}') as { body?: string };
      const record = { id: reviewCommentId, body: parsed.body ?? '' };
      reviewComments.push(record);
      return sendJson(response, 201, record);
    }

    const deleteReviewCommentMatch = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/comments\/(\d+)$/.exec(pathname);
    if (deleteReviewCommentMatch && method === 'DELETE') {
      return sendEmpty(response, 204);
    }

    if (method === 'POST' && url.pathname === '/openrouter/chat/completions') {
      openrouterRequests += 1;
      const parsed = JSON.parse(body || '{}') as { model?: string };
      return sendJson(response, 200, createOpenAICompatibleReviewResult(parsed.model ?? 'openrouter/test-model'));
    }

    if (method === 'POST' && url.pathname === '/openai/chat/completions') {
      openaiCompatibleRequests += 1;
      const parsed = JSON.parse(body || '{}') as { model?: string };
      return sendJson(response, 200, createOpenAICompatibleReviewResult(parsed.model ?? 'gpt-4.1-mini'));
    }

    if (method === 'POST' && url.pathname === '/anthropic/v1/messages') {
      anthropicRequests += 1;
      const parsed = JSON.parse(body || '{}') as { model?: string };
      return sendJson(response, 200, {
        content: [
          {
            type: 'text',
            text: JSON.stringify(createCanonicalReviewPayload(parsed.model ?? 'claude-3-5-sonnet-latest')),
          },
        ],
        usage: {
          input_tokens: 120,
          output_tokens: 40,
        },
      });
    }

    return sendJson(response, 404, { message: 'Not Found' });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const resolvedPort = typeof address === 'object' && address ? address.port : port;

  return {
    port: resolvedPort,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });
    },
    reset() {
      checkRuns.splice(0, checkRuns.length);
      issueComments.splice(0, issueComments.length);
      reviewComments.splice(0, reviewComments.length);
      checkRunId = 0;
      issueCommentId = 0;
      reviewCommentId = 0;
      openrouterRequests = 0;
      openaiCompatibleRequests = 0;
      anthropicRequests = 0;
    },
    snapshot() {
      return {
        github: {
          checkRuns: checkRuns.map((value) => ({ ...value })),
          issueComments: issueComments.map((value) => ({ ...value })),
          reviewComments: reviewComments.map((value) => ({ ...value })),
        },
        providers: {
          openrouterRequests,
          openaiCompatibleRequests,
          anthropicRequests,
        },
      };
    },
  };
}

function createCanonicalReviewPayload(model: string) {
  return {
    outcome: 'success',
    summary: `Found one high-risk issue through ${model}.`,
    findings: [
      {
        path: 'src/github/webhook-handler.ts',
        line: 2,
        severity: 'high',
        title: 'Signature validation can be bypassed',
        body: 'The raw body must be part of the signature verification input.',
      },
    ],
  };
}

function getFixtureContent(path: string): string | null {
  switch (path) {
    case 'README.md':
      return '# Fixture Repo\n\nFocus on webhook verification and GitHub bot reliability.\n';
    case 'package.json':
      return JSON.stringify({
        name: 'openreview-fixture-repo',
        scripts: { build: 'tsc -p tsconfig.json', test: 'vitest run' },
        dependencies: { fastify: '^5.0.0' },
      });
    case 'tsconfig.json':
      return JSON.stringify({ compilerOptions: { module: 'NodeNext', strict: true } });
    case 'docs/readme.md':
      return '# Docs\n\nOperational notes for the fixture repo.\n';
    default:
      return null;
  }
}

function createOpenAICompatibleReviewResult(model: string) {
  return {
    choices: [
      {
        message: {
          content: JSON.stringify(createCanonicalReviewPayload(model)),
        },
      },
    ],
    usage: {
      prompt_tokens: 120,
      completion_tokens: 40,
      total_tokens: 160,
    },
  };
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(body));
}

function sendText(response: ServerResponse, status: number, body: string): void {
  response.statusCode = status;
  response.setHeader('content-type', 'text/plain; charset=utf-8');
  response.end(body);
}

function sendEmpty(response: ServerResponse, status: number): void {
  response.statusCode = status;
  response.end();
}
