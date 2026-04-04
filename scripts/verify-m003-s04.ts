import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { runOpenReviewCli } from '../src/cli/main.js';
import { loadEnv } from '../src/config/env.js';

process.on('unhandledRejection', (error) => {
  console.error(error);
  process.exit(1);
});
process.on('uncaughtException', (error) => {
  console.error(error);
  process.exit(1);
});

const execFileAsync = promisify(execFile);
const dockerEnv = {
  ...process.env,
  DOCKER_HOST: process.env.DOCKER_HOST ?? 'unix:///run/user/1000/docker.sock',
};
process.stdout.write('verify:m003-s04 starting\n');
const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m003-s04-'));
const privateKey = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
}).privateKey;

const profiles = [
  {
    name: 'openrouter',
    provider: 'openrouter',
    appPort: 3340,
    fixturePort: 3940,
    appEnv: {
      OPENREVIEW_PROVIDER: 'openrouter',
      OPENROUTER_BASE_URL: 'http://platform-fixtures:3900/openrouter/chat/completions',
      OPENROUTER_API_KEY: 'or-test-secret',
      OPENROUTER_MODEL: 'openrouter/test-model',
    },
    cliEnv: {
      OPENREVIEW_PROVIDER: 'openrouter',
      OPENROUTER_BASE_URL: 'http://127.0.0.1:3940/openrouter/chat/completions',
      OPENROUTER_API_KEY: 'or-test-secret',
      OPENROUTER_MODEL: 'openrouter/test-model',
    },
    expectedProvider: 'openrouter',
  },
  {
    name: 'openai-compatible',
    provider: 'openai-compatible',
    appPort: 3341,
    fixturePort: 3941,
    appEnv: {
      OPENREVIEW_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_BASE_URL: 'http://platform-fixtures:3900/openai',
      OPENAI_COMPAT_API_KEY: 'sk-test-secret',
      OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
      OPENAI_COMPAT_PROVIDER_NAME: 'openai',
    },
    cliEnv: {
      OPENREVIEW_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_BASE_URL: 'http://127.0.0.1:3941/openai',
      OPENAI_COMPAT_API_KEY: 'sk-test-secret',
      OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
      OPENAI_COMPAT_PROVIDER_NAME: 'openai',
    },
    expectedProvider: 'openai',
  },
  {
    name: 'anthropic',
    provider: 'anthropic',
    appPort: 3342,
    fixturePort: 3942,
    appEnv: {
      OPENREVIEW_PROVIDER: 'anthropic',
      ANTHROPIC_BASE_URL: 'http://platform-fixtures:3900/anthropic',
      ANTHROPIC_API_KEY: 'anthropic-test-secret',
      ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
      ANTHROPIC_VERSION: '2023-06-01',
    },
    cliEnv: {
      OPENREVIEW_PROVIDER: 'anthropic',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:3942/anthropic',
      ANTHROPIC_API_KEY: 'anthropic-test-secret',
      ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
      ANTHROPIC_VERSION: '2023-06-01',
    },
    expectedProvider: 'anthropic',
  },
] as const;

try {
  for (const profile of profiles) {
    process.stdout.write(`verify:m003-s04 profile ${profile.name}\n`);
    const profileDir = join(tempDir, profile.name);
    const dataDir = join(profileDir, 'data');
    const appEnvPath = join(profileDir, 'openreview.env');
    const composeEnvPath = join(profileDir, 'compose.env');
    const overrideComposePath = join(profileDir, 'docker-compose.override.yml');
    const projectName = `openreview-m003-s04-${profile.name}`;

    await mkdir(dataDir, { recursive: true });
    await writeFile(appEnvPath, [
      'NODE_ENV=production',
      'LOG_LEVEL=info',
      'PORT=3000',
      'DATABASE_PATH=/app/data/openreview.sqlite',
      'GITHUB_APP_ID=12345',
      `GITHUB_APP_PRIVATE_KEY=${privateKey.replace(/\n/g, '\\n')}`,
      'GITHUB_WEBHOOK_SECRET=webhook-secret',
      'GITHUB_API_BASE_URL=http://platform-fixtures:3900',
      'OPENROUTER_BASE_URL=https://openrouter.ai/api/v1/chat/completions',
      'OPENROUTER_API_KEY=or-test-secret',
      'OPENROUTER_MODEL=openrouter/test-model',
      'OPENAI_COMPAT_BASE_URL=https://api.openai.com/v1',
      'OPENAI_COMPAT_API_KEY=sk-test-secret',
      'OPENAI_COMPAT_MODEL=gpt-4.1-mini',
      'OPENAI_COMPAT_PROVIDER_NAME=openai',
      'ANTHROPIC_BASE_URL=https://api.anthropic.com',
      'ANTHROPIC_API_KEY=anthropic-test-secret',
      'ANTHROPIC_MODEL=claude-3-5-sonnet-latest',
      'ANTHROPIC_VERSION=2023-06-01',
      ...Object.entries(profile.appEnv).map(([key, value]) => `${key}=${value}`),
    ].join('\n'));
    await writeFile(composeEnvPath, [
      `OPENREVIEW_PORT=${profile.appPort}`,
      `OPENREVIEW_ENV_FILE=${appEnvPath}`,
      `OPENREVIEW_DATA_DIR=${dataDir}`,
      `PLATFORM_FIXTURE_PORT=${profile.fixturePort}`,
    ].join('\n'));
    await writeFile(overrideComposePath, [
      'services:',
      '  platform-fixtures:',
      '    build: .',
      '    command: ["node", "dist/scripts/support/platform-fixture-server-runner.js"]',
      '    environment:',
      '      PORT: "3900"',
      '    ports:',
      '      - "${PLATFORM_FIXTURE_PORT}:3900"',
    ].join('\n'));

    try {
      await dockerCompose(composeEnvPath, overrideComposePath, projectName, ['up', '--build', '-d']);
      await waitForReady(`http://127.0.0.1:${profile.appPort}/readyz`, 90_000);

      const config = await fetchText(`http://127.0.0.1:${profile.appPort}/configz`);
      assert.equal(config.status, 200, `expected /configz for ${profile.name}`);
      assert.match(config.body, new RegExp(`"selected":"${profile.provider}"`), `expected config to show ${profile.provider}`);
      assert.doesNotMatch(config.body, /or-test-secret|sk-test-secret|anthropic-test-secret/, 'expected config to redact all provider secrets');
      assert.doesNotMatch(config.body, /BEGIN PRIVATE KEY/, 'expected config to redact GitHub private key');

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

      const webhookResponse = await fetch(`http://127.0.0.1:${profile.appPort}/webhooks/github`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': `delivery-${profile.name}`,
          'x-hub-signature-256': sign('webhook-secret', webhookBody),
        },
        body: webhookBody,
      });
      if (webhookResponse.status !== 202) {
        const responseBody = await webhookResponse.text();
        const logs = await dockerCompose(composeEnvPath, overrideComposePath, projectName, ['logs', '--tail', '200']).catch(() => ({ stdout: '', stderr: '' }));
        throw new Error([
          `expected webhook to succeed for ${profile.name} but received ${webhookResponse.status}`,
          responseBody,
          logs.stdout,
          logs.stderr,
        ].filter(Boolean).join('\n---\n'));
      }

      const inspectConfig = await dockerComposeExec(composeEnvPath, overrideComposePath, projectName, 'openreview', ['node', 'dist/scripts/inspect-config.js']);
      assert.match(inspectConfig.stdout, new RegExp(`"selected": "${profile.provider}"`), `expected inspect-config to show ${profile.provider}`);
      assert.doesNotMatch(inspectConfig.stdout, /or-test-secret|sk-test-secret|anthropic-test-secret/, 'expected inspect-config to redact provider secrets');

      const inspectRuns = await dockerComposeExec(composeEnvPath, overrideComposePath, projectName, 'openreview', ['node', 'dist/scripts/inspect-runs.js']);
      const parsedRuns = JSON.parse(inspectRuns.stdout) as {
        deliveries: unknown[];
        reviewRuns: Array<{ reviewResult?: { diagnostics?: { provider?: string } } }>;
        publications: unknown[];
      };
      assert.equal(parsedRuns.deliveries.length, 1, `expected one delivery for ${profile.name}`);
      assert.equal(parsedRuns.reviewRuns.length, 1, `expected one run for ${profile.name}`);
      assert.equal(parsedRuns.publications.length, 1, `expected one publication for ${profile.name}`);
      assert.equal(parsedRuns.reviewRuns[0]?.reviewResult?.diagnostics?.provider, profile.expectedProvider);

      const cliEnv = loadEnv({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: String(profile.appPort),
        DATABASE_PATH: join(profileDir, 'cli.sqlite'),
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: privateKey,
        GITHUB_WEBHOOK_SECRET: 'webhook-secret',
        GITHUB_API_BASE_URL: `http://127.0.0.1:${profile.fixturePort}`,
        OPENROUTER_BASE_URL: 'https://openrouter.ai/api/v1/chat/completions',
        OPENROUTER_API_KEY: 'or-test-secret',
        OPENROUTER_MODEL: 'openrouter/test-model',
        OPENAI_COMPAT_BASE_URL: 'https://api.openai.com/v1',
        OPENAI_COMPAT_API_KEY: 'sk-test-secret',
        OPENAI_COMPAT_MODEL: 'gpt-4.1-mini',
        OPENAI_COMPAT_PROVIDER_NAME: 'openai',
        ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
        ANTHROPIC_API_KEY: 'anthropic-test-secret',
        ANTHROPIC_MODEL: 'claude-3-5-sonnet-latest',
        ANTHROPIC_VERSION: '2023-06-01',
        ...profile.cliEnv,
      });

      const repo = await createGitFixtureRepo(profileDir);
      const cliResult = await runOpenReviewCli(['--staged', '--cwd', repo], { env: cliEnv });
      assert.equal(cliResult.exitCode, 0, `expected CLI to succeed for ${profile.name}`);
      assert.match(cliResult.stdout, new RegExp(`provider: ${profile.expectedProvider}`), `expected CLI diagnostics for ${profile.name}`);
      assert.doesNotMatch(cliResult.stdout, /or-test-secret|sk-test-secret|anthropic-test-secret/, 'expected CLI output to redact provider secrets');
      await rm(repo, { recursive: true, force: true });
    } finally {
      await dockerCompose(composeEnvPath, overrideComposePath, projectName, ['down', '--remove-orphans']).catch(() => undefined);
    }
  }

  process.stdout.write('M003/S04 verification passed: fresh self-host deployments complete hosted and CLI review flows through OpenRouter, OpenAI-compatible, and Anthropic profiles with authoritative inspection surfaces.\n');
} finally {
  await rm(tempDir, { recursive: true, force: true });
}

async function dockerCompose(
  composeEnvPath: string,
  overrideComposePath: string,
  projectName: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(
    '/usr/bin/docker',
    ['compose', '--env-file', composeEnvPath, '-f', 'docker-compose.yml', '-f', overrideComposePath, '-p', projectName, ...args],
    {
      cwd: process.cwd(),
      timeout: 180_000,
      env: dockerEnv,
    },
  );
}

async function dockerComposeExec(
  composeEnvPath: string,
  overrideComposePath: string,
  projectName: string,
  service: string,
  command: string[],
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(
    '/usr/bin/docker',
    ['compose', '--env-file', composeEnvPath, '-f', 'docker-compose.yml', '-f', overrideComposePath, '-p', projectName, 'exec', '-T', service, ...command],
    {
      cwd: process.cwd(),
      timeout: 180_000,
      env: dockerEnv,
    },
  );
}

async function waitForReady(url: string, timeoutMs: number): Promise<void> {
  const startedAt = Date.now();
  let lastError: unknown;

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }

      lastError = new Error(`Received ${response.status} from ${url}`);
    } catch (error) {
      lastError = error;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw lastError instanceof Error ? lastError : new Error(`Timed out waiting for ${url}`);
}

async function fetchText(url: string): Promise<{ status: number; body: string }> {
  const response = await fetch(url);
  return {
    status: response.status,
    body: await response.text(),
  };
}

function sign(secret: string, body: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

async function createGitFixtureRepo(parentDir: string): Promise<string> {
  const repo = await mkdtemp(join(parentDir, 'cli-fixture-'));
  await mkdir(join(repo, 'src/github'), { recursive: true });
  await writeFile(join(repo, 'src/github/webhook-handler.ts'), [
    'export function verifySignature(signature: string, rawBody: string) {',
    '  return signature === rawBody;',
    '}',
    '',
  ].join('\n'));
  await execFileAsync('git', ['init', '-b', 'main'], { cwd: repo });
  await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  await execFileAsync('git', ['config', 'user.name', 'OpenReview Test'], { cwd: repo });
  await execFileAsync('git', ['add', '.'], { cwd: repo });
  await execFileAsync('git', ['commit', '-m', 'initial'], { cwd: repo });
  await writeFile(join(repo, 'src/github/webhook-handler.ts'), [
    'export function verifySignature(signature: string, rawBody: string) {',
    '  const accepted = signature === rawBody;',
    '  return accepted;',
    '}',
    '',
  ].join('\n'));
  await execFileAsync('git', ['add', 'src/github/webhook-handler.ts'], { cwd: repo });
  return repo;
}
