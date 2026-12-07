import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Socket } from 'node:net';
import { serve } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono, type Context } from 'hono';
import { WebSocket } from 'ws';
import { uuidv7 } from 'uuidv7';
import { FILE_MAX_BYTES, FILE_MAX_COUNT, HarnessRequestSchema } from '@lucidity/shared';
import { isAppError } from '../lib/errors.js';
import { createRoomHandler } from './index.js';
import { createUpdateHandler } from './updates.js';
import {
  clientNetwork,
  createRelayLimits,
  limitRelayFrames,
  ROOM_MAX_FRAME_BYTES,
  TokenBuckets,
  type RelayLimits,
} from './limits.js';

const computers = {
  get: async () => null,
  observe: async (_userId: string, id: string, name: string) => ({ id, name, pairedAt: '', lastSeenAt: '' }),
};

async function relay(t: TestContext, limits: RelayLimits = createRelayLimits()) {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket, wss } = createNodeWebSocket({ app });
  limitRelayFrames(wss);
  app.onError((error, c) =>
    isAppError(error) ? c.json({ error: error.message }, error.statusCode) : c.text('failed', 500));
  const authenticated: string[] = [];
  const authenticate = async (c: Context) => {
    const id = c.req.query('userId');
    authenticated.push(id ?? '');
    return id ? { id } : null;
  };
  app.get('/api/room', createRoomHandler(upgradeWebSocket, authenticate, computers,
    { async receive() {} }, { async receive() {} }, limits));
  app.get('/api/computer-updates', createUpdateHandler(upgradeWebSocket, authenticate, computers, limits));
  const accepted: Socket[] = [];
  wss.on('connection', (ws) => accepted.push((ws as unknown as { _socket: Socket })._socket));
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  injectWebSocket(server);
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  const sockets: WebSocket[] = [];
  t.after(() => {
    for (const socket of sockets) socket.terminate();
    server.close();
  });
  /** Resolves to 'open', or to the HTTP status that refused the upgrade. */
  const dial = (query: string, headers: Record<string, string> = {}, path = '/api/room') => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}?${query}`, { headers });
    sockets.push(ws);
    ws.on('error', () => {});
    const result = new Promise<'open' | number>((resolve) => {
      ws.once('open', () => resolve('open'));
      ws.once('unexpected-response', (_request, response) => resolve(response.statusCode!));
    });
    return { ws, result };
  };
  return { dial, accepted, authenticated };
}

/** Every attachment slot full of an inline document, with the longest worst-case text. */
function largestRequest() {
  const dataBase64 = 'A'.repeat(Math.ceil(FILE_MAX_BYTES / 3) * 4);
  const request = {
    id: uuidv7(), kind: 'code', repoId: 'owner/repository', provider: 'codex',
    prompt: '\u0001'.repeat(8000),
    handoff: { from: 'claude', transcript: '\u0001'.repeat(120_000) },
    files: Array.from({ length: FILE_MAX_COUNT }, (_, index) => ({
      name: `${index}`.padEnd(180, 'n'), mediaType: 'application/octet-stream', dataBase64,
    })),
  };
  HarnessRequestSchema.parse(request);
  return JSON.stringify(request);
}

test('the largest request the schemas allow still crosses the relay', async (t) => {
  const { dial } = await relay(t);
  const daemon = dial('role=daemon&userId=large');
  const phone = dial('role=phone&userId=large');
  assert.equal(await daemon.result, 'open');
  assert.equal(await phone.result, 'open');
  const frame = largestRequest();
  assert.ok(Buffer.byteLength(frame) < ROOM_MAX_FRAME_BYTES);
  const received = new Promise<number>((resolve) => daemon.ws.on('message', (data: Buffer) => {
    if (data.length > 1024) resolve(data.length);
  }));
  phone.ws.send(frame);
  assert.equal(await received, Buffer.byteLength(frame));
});

test('a frame over the cap closes its sender and is not delivered', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { dial } = await relay(t);
  const daemon = dial('role=daemon&userId=oversize');
  const phone = dial('role=phone&userId=oversize');
  await daemon.result;
  await phone.result;
  const delivered = new Promise<string>((resolve) => daemon.ws.on('message', (data: Buffer) => {
    if (data.length > 1024) resolve('delivered');
  }));
  const closed = once(phone.ws, 'close').then(([code]) => code as number);
  phone.ws.send(Buffer.alloc(ROOM_MAX_FRAME_BYTES + 1, 'a'), { binary: false });
  assert.equal(await Promise.race([closed, delivered]), 1009);
  assert.equal(warn.mock.callCount(), 1);
});

test('a socket that failed sign-in gets its close code and is not read', async (t) => {
  const { dial, accepted } = await relay(t);
  const anonymous = dial('role=phone');
  const closed = once(anonymous.ws, 'close');
  anonymous.ws.once('open', () => anonymous.ws.send(Buffer.alloc(8 * 1024 * 1024)));
  const [code] = await closed;
  assert.equal(code, 4401);
  assert.ok(accepted[0]!.bytesRead < 1024 * 1024, `relay read ${accepted[0]!.bytesRead} bytes`);
});

test('an account that dials too fast is refused before the upgrade, and recovers', async (t) => {
  let now = 0;
  const { dial } = await relay(t, createRelayLimits({ account: { burst: 3, perSecond: 1 }, now: () => now }));
  for (let attempt = 0; attempt < 3; attempt++)
    assert.equal(await dial('role=phone&userId=busy').result, 'open');
  assert.equal(await dial('role=phone&userId=busy').result, 429);
  assert.equal(await dial('role=daemon&userId=busy').result, 'open', 'a flapping phone must not lock out the computer');
  assert.equal(await dial('role=phone&userId=other').result, 'open');
  now += 1000;
  assert.equal(await dial('role=phone&userId=busy').result, 'open');
});

test('a network that dials too fast is refused before authentication', async (t) => {
  const { dial, authenticated } = await relay(t, createRelayLimits({ network: { burst: 2, perSecond: 1 }, now: () => 0 }));
  const from = (forwarded: string) => ({ 'x-forwarded-for': forwarded });
  assert.equal(await dial('role=phone&userId=a', from('203.0.113.7')).result, 'open');
  assert.equal(await dial('role=phone', from('203.0.113.7')).result, 'open');
  assert.equal(await dial('role=phone&userId=b', from('198.51.100.1, 203.0.113.7')).result, 429,
    'only the address the proxy appended counts');
  assert.equal(authenticated.length, 2);
  assert.equal(await dial('role=phone&userId=c&protocol=1&device=d', from('203.0.113.7'), '/api/computer-updates').result, 429);
  assert.equal(await dial('role=phone&userId=d', from('203.0.113.8')).result, 'open');
});

test('devices flapping on a bad network are never refused, a flood is', () => {
  let now = 0;
  const limits = createRelayLimits({ now: () => now });
  // A phone, a tablet and a desktop each redialling every second for ten minutes.
  for (let second = 0; second < 600; second++, now += 1000)
    for (let device = 0; device < 3; device++) limits.admitAccount('flapping', 'room:phone');
  let admitted = 0;
  assert.throws(() => { for (; admitted < 10_000; admitted++) limits.admitAccount('flood', 'room:phone'); });
  assert.equal(admitted, 120);
});

test('the client network comes from the proxy only when the peer is the proxy', () => {
  assert.equal(clientNetwork('::ffff:172.18.0.1', '203.0.113.7'), '203.0.113.7');
  assert.equal(clientNetwork('127.0.0.1', undefined), undefined);
  assert.equal(clientNetwork('172.18.0.1', 'not-an-address'), undefined);
  assert.equal(clientNetwork('203.0.113.9', '198.51.100.1'), '203.0.113.9');
  assert.equal(clientNetwork('::1', '2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(clientNetwork('::1', '2001:0db8:0001:0002::9'), '2001:db8:1:2::/64');
  assert.equal(clientNetwork(undefined, '203.0.113.7'), undefined);
});

test('bucket memory is bounded and keeps the recently used keys', () => {
  const buckets = new TokenBuckets({ burst: 1, perSecond: 0.001 }, () => 0, 2);
  buckets.take('a');
  buckets.take('b');
  buckets.take('a');
  buckets.take('c');
  assert.equal(buckets.size, 2);
  assert.equal(buckets.take('a'), false);
  assert.equal(buckets.take('b'), true);
});
