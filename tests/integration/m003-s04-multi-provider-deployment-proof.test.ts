import crypto from 'node:crypto';

import { afterEach, describe, expect, it } from 'vitest';

import { runOpenReviewCli } from '../../src/cli/main.js';
import { buildServerRuntime, type ServerRuntime } from '../../src/http/server.js';
import { startPlatformFixtureServer, type PlatformFixtureServer } from '../../scripts/support/platform-fixture-server.js';
import { createGitFixtureRepo, type GitFixtureRepo } from '../support/git-fixture.js';
import { makeTestEnv, TEST_ADMIN_TOKEN } from '../support/env.js';

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('M003 S04 final multi-provider deployment proof', () => {
  const runtimes: ServerRuntime[] = [];
  const fixtures: GitFixtureRepo[] = [];
  let platformFixture: PlatformFixtureServer | null = null;

  afterEach(async () => {
    while (runtimes.length > 0) {
      await runtimes.pop()?.close();
    }

    while (fixtures.length > 0) {
      await fixtures.pop()?.cleanup();
    }

    await platformFixture?.close();
    platformFixture = null;
  });

  it('drives the real review loop through OpenRouter, OpenAI-compatible, and Anthropic profiles with canonical inspection surfaces', async () => {
    platformFixture = await startPlatformFixtureServer();
    const githubBaseUrl = `http://127.0.0.1:${platformFixture.port}`;
    const privateKey = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    }).privateKey;

    const profiles = [
      {
        name: 'openrouter',
        expectedProvider: 'openrouter',
        env: {
          OPENREVIEW_PROVIDER: 'openrouter' as const,
          OPENROUTER_BASE_URL: `http://127.0.0.1:${platformFixture.port}/openrouter/chat/completions`,
          OPENROUTER_API_KEY: 'or-test-secret',
          OPENROUTER_MODEL: 'openrouter/test-model',
        },
      },
      {
        name: 'openai-compatible',
        expectedProvider: 'openai',
        env: {
          OPENREVIEW_PROVIDER: 'openai-compatible' as const,
          OPENAI_COMPAT_BASE_URL: `http://127.0.0.1:${platformFixture.port}/openai`,
          OPENAI_COMPAT_API_KEY: 'sk-test-secret',
          OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
          OPENAI_COMPAT_PROVIDER_NAME: 'openai',
        },
      },
      {
        name: 'anthropic',
        expectedProvider: 'anthropic',
        env: {
          OPENREVIEW_PROVIDER: 'anthropic' as const,
          ANTHROPIC_BASE_URL: `http://127.0.0.1:${platformFixture.port}/anthropic`,
          ANTHROPIC_API_KEY: 'anthropic-test-secret',
          ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
          ANTHROPIC_VERSION: '2023-06-01',
        },
      },
    ];

    for (const [index, profile] of profiles.entries()) {
      platformFixture.reset();
      const env = makeTestEnv({
        PORT: 3340 + index,
        DATABASE_PATH: ':memory:',
        GITHUB_APP_PRIVATE_KEY: privateKey,
        GITHUB_API_BASE_URL: githubBaseUrl,
        ...profile.env,
      });

      const runtime = await buildServerRuntime({ env });
      runtimes.push(runtime);

      const webhookBody = JSON.stringify({
        action: 'opened',
        installation: { id: 7 },
        number: 42,
        pull_request: {
          number: 42,
          head: { sha: 'abc123def456' },
        },
        repository: { full_name: 'octo-org/openreview-fixtures' },
      });

      const response = await runtime.app.inject({
        method: 'POST',
        url: '/webhooks/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': `delivery-${profile.name}`,
          'x-hub-signature-256': sign(env.GITHUB_WEBHOOK_SECRET, webhookBody),
        },
        payload: webhookBody,
      });

      expect(response.statusCode).toBe(202);
      expect(runtime.store.listReviewRuns()).toEqual([
        expect.objectContaining({
          deliveryId: `delivery-${profile.name}`,
          reviewResult: expect.objectContaining({
            diagnostics: expect.objectContaining({
              provider: profile.expectedProvider,
            }),
          }),
        }),
      ]);
      expect(runtime.store.listReviewPublications()).toHaveLength(1);

      const ready = await runtime.app.inject({ method: 'GET', url: '/readyz' });
      expect(ready.statusCode).toBe(200);

      const config = await runtime.app.inject({ method: 'GET', url: '/configz', headers: { authorization: `Bearer ${TEST_ADMIN_TOKEN}` } });
      expect(config.statusCode).toBe(200);
      expect(config.body).toContain(`"selected":"${profile.env.OPENREVIEW_PROVIDER}"`);
      expect(config.body).not.toContain('or-test-secret');
      expect(config.body).not.toContain('sk-test-secret');
      expect(config.body).not.toContain('anthropic-test-secret');

      const repo = await createGitFixtureRepo('staged');
      fixtures.push(repo);
      const cliResult = await runOpenReviewCli(['--staged', '--cwd', repo.cwd], { env });

      expect(cliResult.exitCode).toBe(0);
      expect(cliResult.stdout).toContain(`provider: ${profile.expectedProvider}`);
      expect(cliResult.stdout).not.toContain('or-test-secret');
      expect(cliResult.stdout).not.toContain('sk-test-secret');
      expect(cliResult.stdout).not.toContain('anthropic-test-secret');

      const snapshot = platformFixture.snapshot();
      expect(snapshot.github.checkRuns.length).toBeGreaterThan(0);
      expect(snapshot.github.issueComments.length).toBeGreaterThan(0);
      if (profile.name === 'openrouter') {
        expect(snapshot.providers.openrouterRequests).toBe(2);
      }
      if (profile.name === 'openai-compatible') {
        expect(snapshot.providers.openaiCompatibleRequests).toBe(2);
      }
      if (profile.name === 'anthropic') {
        expect(snapshot.providers.anthropicRequests).toBe(2);
      }

      await runtime.close();
      runtimes.pop();
    }
  });
});
