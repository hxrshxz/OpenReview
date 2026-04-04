import { startPlatformFixtureServer } from './platform-fixture-server.js';

const port = Number(process.env.PORT ?? '3900');
const server = await startPlatformFixtureServer(port);

process.stdout.write(`platform-fixture-server listening on ${server.port}\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
