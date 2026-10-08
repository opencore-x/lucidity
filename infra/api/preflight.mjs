// Exercise the real HTTP/WebSocket app before transferring worker ownership.
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { serve } = requireApi('@hono/node-server');
const { createApp } = await import('../../apps/api/dist/app.js');
const { startRoomHeartbeat, closeRoomConnections } = await import('../../apps/api/dist/room/index.js');
const { shutdownServer } = await import('../../apps/api/dist/shutdown.js');
const { app, injectWebSocket } = createApp();
const server = serve({ fetch: app.fetch, port: Number(process.env.PORT) || 3001 });
injectWebSocket(server);
const stopHeartbeat = startRoomHeartbeat();
process.once('SIGTERM', () => {
  stopHeartbeat();
  void shutdownServer({ server, stopWorker: async () => {}, closeSockets: closeRoomConnections })
    .finally(() => process.exit(0));
});
