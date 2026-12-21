// Used only by scripts/code-chat-reliability/run.ts.
import assert from 'node:assert/strict';
import { serve } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono, type Context } from 'hono';
import type { WSEvents } from 'hono/ws';
import { WebSocket } from 'ws';
import { uuidv7 } from 'uuidv7';
import { closeAccountConnections, closeRoomConnections, createRoomHandler } from '../src/room/index.js';

export { WebSocket, uuidv7 };
export const account = 'code-reliability-fixture';
export const desktopToken = 'desktop-reliability-fixture';
const daemonToken = 'luc_reliability_fixture';

type WireHook = (peer: string, raw: string, forward: () => void) => void;

export async function startRelay(inbound: WireHook, outbound: WireHook) {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  let daemon: WebSocket | undefined;
  // createRoomHandler uses the middleware overload of the Hono factory.
  const upgrade = ((events: (context: Context) => Promise<WSEvents<WebSocket>>) => upgradeWebSocket(async context => {
    const peer = context.req.query('role') === 'daemon' ? 'daemon' : context.req.query('device') ?? '';
    const handlers = await events(context);
    return {
      ...handlers,
      onOpen(event, socket) {
        assert.ok(socket.raw);
        if (peer === 'daemon') daemon = socket.raw;
        const send = socket.send.bind(socket);
        socket.send = (data, options) => outbound(peer, String(data), () => send(data, options));
        handlers.onOpen?.(event, socket);
      },
      onMessage(event, socket) {
        inbound(peer, String(event.data), () => handlers.onMessage?.(event, socket));
      },
    };
  })) as typeof upgradeWebSocket;
  let computer: Awaited<ReturnType<import('../src/room/computers.js').ComputerStore['get']>> = null;
  const now = new Date(0).toISOString();
  const noPush = { async receive() {} };
  app.get('/api/room', createRoomHandler(upgrade, async context => {
    const token = context.req.query('role') === 'daemon' ? daemonToken : desktopToken;
    return context.req.header('authorization') === `Bearer ${token}` ? { id: account } : null;
  }, {
    get: async () => computer,
    observe: async (_account, id, name) => computer = { id, name, pairedAt: now, lastSeenAt: now },
  }, noPush, noPush));
  const { server, port } = await new Promise<{ server: ReturnType<typeof serve>; port: number }>((resolve, reject) => {
    const server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch }, address => resolve({ server, port: address.port }));
    server.once('error', reject);
    injectWebSocket(server);
  });
  return {
    room: `ws://127.0.0.1:${port}/api/room`,
    api: `http://127.0.0.1:${port}`,
    direct(raw: string) {
      assert.equal(daemon?.readyState, WebSocket.OPEN, 'The fixture daemon must be connected');
      daemon!.send(raw);
    },
    async close() {
      closeRoomConnections(true);
      closeAccountConnections(account);
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
export { RoomClient, type ClientSocket, type RoomFrame } from '@lucidity/shared/room-client';
export { CodeRequestSchema } from '@lucidity/shared';
