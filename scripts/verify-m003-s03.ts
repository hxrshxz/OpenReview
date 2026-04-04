import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const execFileAsync = promisify(execFile);
const tempDir = await mkdtemp(join(tmpdir(), 'openreview-m003-s03-'));
const dataDir = join(tempDir, 'data');
const appEnvPath = join(tempDir, 'openreview.env');
const composeEnvPath = join(tempDir, 'compose.env');
const port = 3339;
const projectName = 'openreview-m003-s03';

await mkdir(dataDir, { recursive: true });
await writeFile(appEnvPath, [
  'NODE_ENV=production',
  'LOG_LEVEL=info',
  'PORT=3000',
  'DATABASE_PATH=/app/data/openreview.sqlite',
  'GITHUB_APP_ID=12345',
  'GITHUB_APP_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\\nTEST\\n-----END PRIVATE KEY-----',
  'GITHUB_WEBHOOK_SECRET=webhook-secret',
  'OPENREVIEW_PROVIDER=anthropic',
  'ANTHROPIC_BASE_URL=https://api.anthropic.com',
  'ANTHROPIC_API_KEY=anthropic-test-secret',
  'ANTHROPIC_MODEL=claude-3-5-sonnet-latest',
  'ANTHROPIC_VERSION=2023-06-01',
].join('\n'));
await writeFile(composeEnvPath, [
  `OPENREVIEW_PORT=${port}`,
  `OPENREVIEW_ENV_FILE=${appEnvPath}`,
  `OPENREVIEW_DATA_DIR=${dataDir}`,
].join('\n'));

const dockerEnv = {
  ...process.env,
  DOCKER_HOST: process.env.DOCKER_HOST ?? 'unix:///run/user/1000/docker.sock',
};

try {
  await dockerCompose(['up', '--build', '-d']);
  await waitForReady(`http://127.0.0.1:${port}/readyz`, 60_000);

  const health = await fetchJson(`http://127.0.0.1:${port}/healthz`);
  assert.equal(health.status, 200, 'expected /healthz to respond successfully');
  assert.equal(health.body.status, 'ok');

  const ready = await fetchJson(`http://127.0.0.1:${port}/readyz`);
  assert.equal(ready.status, 200, 'expected /readyz to respond successfully');
  assert.equal(ready.body.status, 'ready');
  assert.equal(ready.body.checks.storage, 'ok');

  const config = await fetchText(`http://127.0.0.1:${port}/configz`);
  assert.equal(config.status, 200, 'expected /configz to respond successfully');
  assert.match(config.body, /"selected":"anthropic"/, 'expected config inspection to show selected provider');
  assert.match(config.body, /"apiKeyConfigured":true/, 'expected config inspection to show redacted credential presence');
  assert.doesNotMatch(config.body, /anthropic-test-secret/, 'expected config inspection to redact secrets');
  assert.doesNotMatch(config.body, /-----BEGIN PRIVATE KEY-----/, 'expected config inspection to redact GitHub private key');

  const inspectConfig = await dockerComposeExec(['node', 'dist/scripts/inspect-config.js']);
  assert.match(inspectConfig.stdout, /"selected": "anthropic"/, 'expected in-container inspect-config to show Anthropic');
  assert.doesNotMatch(inspectConfig.stdout, /anthropic-test-secret/, 'expected inspect-config to redact Anthropic secrets');

  const inspectRunsBeforeRestart = await dockerComposeExec(['node', 'dist/scripts/inspect-runs.js']);
  const parsedRunsBeforeRestart = JSON.parse(inspectRunsBeforeRestart.stdout) as {
    deliveries: unknown[];
    reviewRuns: unknown[];
    publications: unknown[];
  };
  assert.deepEqual(parsedRunsBeforeRestart, {
    deliveries: [],
    reviewRuns: [],
    publications: [],
  }, 'expected persisted-state inspection to work before restart');

  await dockerCompose(['restart', 'openreview']);
  await waitForReady(`http://127.0.0.1:${port}/readyz`, 60_000);

  const readyAfterRestart = await fetchJson(`http://127.0.0.1:${port}/readyz`);
  assert.equal(readyAfterRestart.status, 200, 'expected /readyz to recover after restart');
  assert.equal(readyAfterRestart.body.status, 'ready');

  const inspectRunsAfterRestart = await dockerComposeExec(['node', 'dist/scripts/inspect-runs.js']);
  const parsedRunsAfterRestart = JSON.parse(inspectRunsAfterRestart.stdout) as {
    deliveries: unknown[];
    reviewRuns: unknown[];
    publications: unknown[];
  };
  assert.deepEqual(parsedRunsAfterRestart, {
    deliveries: [],
    reviewRuns: [],
    publications: [],
  }, 'expected persisted-state inspection to remain available after restart');

  process.stdout.write('M003/S03 verification passed: compose-based self-hosting exposes health, readiness, redacted config inspection, and restart-safe state inspection.\n');
} finally {
  await dockerCompose(['down', '--remove-orphans']).catch(() => undefined);
  await rm(tempDir, { recursive: true, force: true });
}

async function dockerCompose(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('/usr/bin/docker', ['compose', '--env-file', composeEnvPath, '-p', projectName, ...args], {
    cwd: process.cwd(),
    timeout: 120_000,
    env: dockerEnv,
  });
}

async function dockerComposeExec(command: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('/usr/bin/docker', ['compose', '--env-file', composeEnvPath, '-p', projectName, 'exec', '-T', 'openreview', ...command], {
    cwd: process.cwd(),
    timeout: 120_000,
    env: dockerEnv,
  });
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

async function fetchJson(url: string): Promise<{ status: number; body: any }> {
  const response = await fetch(url);
  return {
    status: response.status,
    body: await response.json(),
  };
}

async function fetchText(url: string): Promise<{ status: number; body: string }> {
  const response = await fetch(url);
  return {
    status: response.status,
    body: await response.text(),
  };
}
