import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { startRoomHeartbeat } from './room/index.js';
import { startSmartCaptureWorker } from './smartCapture/worker.js';

const { app, injectWebSocket } = createApp();

const port = Number(process.env.PORT) || 3001;

const server = serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Server running on port ${info.port}`);
  },
);

// Attach the WebSocket upgrade handler to the same server, then start the
// room's heartbeat sweep (reaps half-open phone/daemon sockets).
injectWebSocket(server);
startRoomHeartbeat();
const stopSmartCapture = startSmartCaptureWorker();
process.once('SIGTERM', () => {
  void stopSmartCapture().finally(() => server.close(() => process.exit(0)));
});
