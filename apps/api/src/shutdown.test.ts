import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { serve, type ServerType } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { WebSocket } from 'ws';
import { createRoomHandler, closeRoomConnections } from './room/index.js';
import { shutdownServer } from './shutdown.js';

test('shutdown closes real room upgrades even when smart capture is disabled', async () => {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  app.get('/room', createRoomHandler(upgradeWebSocket, async () => ({ id: 'shutdown-test' }), {
    get: async () => null, observe: async () => { throw new Error('Unused'); },
  }));
  let server: ServerType;
  const port = await new Promise<number>(resolve => {
    server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, info => resolve(info.port));
    injectWebSocket(server);
  });
  const peer = new WebSocket(`ws://127.0.0.1:${port}/room?role=phone`);
  try {
    await once(peer, 'open');
    const closed = once(peer, 'close');
    await shutdownServer({ server: server!, stopWorker: async () => {}, closeSockets: closeRoomConnections, timeoutMs: 1000 });
    assert.equal((await closed)[0], 1012);
    assert.equal(server!.listening, false);
  } finally { peer.terminate(); server!.close(); }
});

test('an unresponsive worker cannot hold a deployment open indefinitely', async () => {
  const server = serve({ fetch: () => new Response('ok'), hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const calls: boolean[] = [];
  await shutdownServer({ server, stopWorker: () => new Promise(() => {}), closeSockets: force => calls.push(force), timeoutMs: 30 });
  assert.deepEqual(calls, [false, true]);
  assert.equal(server.listening, false);
});
