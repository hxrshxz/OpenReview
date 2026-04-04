import { spawn } from 'node:child_process';

const commands = [
  'npm run verify:m003-s01',
  'npm run verify:m003-s02',
  'npm run verify:m003-s03',
  'DOCKER_HOST=${DOCKER_HOST:-unix:///run/user/1000/docker.sock} npx tsx scripts/verify-m003-s04.ts',
];

for (const command of commands) {
  await runShellCommand(command);
}

process.stdout.write('M003 verification passed: provider breadth, native adapter coverage, self-host operations, and final multi-provider deployment proof all passed.\n');

function runShellCommand(command: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/bash', ['-lc', `export XDG_RUNTIME_DIR=${process.env.XDG_RUNTIME_DIR ?? '/run/user/1000'}; ${command}`], {
      cwd: process.cwd(),
      env: {
        ...process.env,
      },
      stdio: 'inherit',
    });

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`Command failed with code ${String(code)}: ${command}`));
    });
  });
}
