// Hosted task-sync rehearsal against the separate Neon project. Keep production's
// worker entry point unchanged; live Clerk is used only to authenticate testers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const database = new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV, 'production');
assert.equal(
  database.hostname,
  'ep-wandering-block-azsl7dqj.c-3.ap-southeast-1.aws.neon.tech',
  'This entry point is restricted to the isolated staging project',
);
assert.equal(database.pathname, '/lucidity_sync_staging');
assert.equal(database.username, 'lucidity_staging_owner');
assert.equal(process.env.POWERSYNC_URL, 'https://sync-staging.lucidity.my');

const requireApi = createRequire(
  new URL('../../apps/api/package.json', import.meta.url),
);
const { serve } = requireApi('@hono/node-server');
const { createApp } = await import('../../apps/api/dist/app.js');
const { shutdownServer } = await import('../../apps/api/dist/shutdown.js');
const { app } = createApp();
const allowedRoots = new Set([
  'sync',
  'users',
  'tasks',
  'projects',
  'milestones',
  'search',
]);
const server = serve({
  port: 3002,
  fetch(request, ...args) {
    const pathname = new URL(request.url).pathname;
    const segments = pathname.split('/');
    if (
      pathname !== '/' &&
      !(segments[1] === 'api' && allowedRoots.has(segments[2]))
    ) {
      return Response.json(
        {
          error: 'This staging API exposes only the task-sync rehearsal routes',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return app.fetch(request, ...args);
  },
});

// No account deletion, push, capture, retention or recurrence workers, and no
// room/WebSocket endpoints. Task writes still use the real API and transactions.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    void shutdownServer({
      server,
      stopWorker: async () => {},
      closeSockets: () => {},
    }).finally(() => process.exit(0));
  });
}
