import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { startRoomHeartbeat, closeRoomConnections } from './room/index.js';
import { startSmartCaptureWorker } from './smartCapture/worker.js';
import { startTaskRetentionWorker } from './lib/taskTrash.js';
import { startOccurrenceWorker } from './lib/taskOccurrences.js';
import { startReminderWorker } from './lib/reminderDelivery.js';
import { startAccountDeletionWorker } from './lib/accountDeletion.js';
import { startMessageReportRetention } from './lib/messageReportRetention.js';
import { keepInstallersLatest } from './routes/desktopDownloads.js';

import { shutdownServer } from './shutdown.js';

const { app, injectWebSocket } = createApp();

// LUCIDITY_PORT is the first port of a Lucidity worktree's own block, so a worktree's API
// never lands on the main checkout's 3001.
const port = Number(process.env.PORT) || Number(process.env.LUCIDITY_PORT) || 3001;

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
const stopHeartbeat = startRoomHeartbeat();
const stopSmartCapture = startSmartCaptureWorker();
const stopTaskRetention = startTaskRetentionWorker();
const stopOccurrences = startOccurrenceWorker();
const stopReminders = startReminderWorker();
const stopAccountDeletions = startAccountDeletionWorker();
const stopMessageReportRetention = startMessageReportRetention();
const stopInstallerRefresh = keepInstallersLatest();
process.once('SIGTERM', () => {
  stopHeartbeat();
  stopTaskRetention();
  stopInstallerRefresh();
  void shutdownServer({ server, stopWorker: async () => {
    await Promise.all([stopSmartCapture(), stopOccurrences(), stopReminders(), stopAccountDeletions(), stopMessageReportRetention()]);
  }, closeSockets: closeRoomConnections })
    .finally(() => process.exit(0));
});
