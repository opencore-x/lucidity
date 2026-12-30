import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { DesktopConnection } from './connection.js';
import type { HostEvent } from './protocol.js';

test('connection health discards observations when the selected computer changes', async () => {
  const connection = Object.create(DesktopConnection.prototype) as DesktopConnection;
  let computerId = 'selected';
  let finish!: (reply: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  let reads = 0;
  Object.defineProperties(connection, {
    client: { value: { request: (request: { kind: string; connectionHealth: unknown }) => {
      reads++;
      assert.equal(request.kind, 'getConfig');
      assert.deepEqual(request.connectionHealth, { computerId: 'selected', history: true });
      return pending;
    } } },
    view: { get: () => ({ auth: 'signed-in', account: { id: 'account' }, connected: true,
      presence: { daemonConnected: true, computer: { id: computerId } } }) },
  });
  assert.equal(await connection.connectionHealth({ accountId: 'other', computerId, history: true }), null);
  assert.equal(reads, 0);
  const read = connection.connectionHealth({ accountId: 'account', computerId, history: true });
  computerId = 'replacement';
  finish({ kind: 'config', connectionHealth: { computerId: 'selected', sampledAt: 1 } });
  assert.equal(await read, null);
  assert.equal(reads, 1);
});

test('closing during cached sign-in decryption leaves no late startup activity', { timeout: 5000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lucidity-desktop-closed-startup-'));
  const origin = 'https://offline.invalid';
  await writeFile(path.join(directory, 'device-profile.json'), JSON.stringify({ name: 'Fixture Desktop', kind: 'desktop' }));
  await writeFile(path.join(directory, 'desktop-device-id'), randomUUID());
  await writeFile(path.join(directory, 'desktop-account.enc'), JSON.stringify({
    id: randomUUID(), code: 'A'.repeat(24), expiresAt: new Date(0).toISOString(), apiUrl: origin,
    secret: 'a'.repeat(64), key: `luc_pc_${'b'.repeat(64)}`,
    account: { id: randomUUID(), name: 'Fixture', email: 'fixture@example.com' },
  }));
  const network: string[] = [], events: HostEvent[] = [];
  t.mock.method(Socket.prototype, 'connect', () => { network.push('socket'); throw new Error('Network blocked by fixture'); });
  t.mock.method(globalThis, 'fetch', async (input: URL) => {
    network.push(new URL(input).pathname); throw new Error('Network blocked by fixture');
  });
  let entered!: () => void, release!: () => void;
  const decrypting = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const connection = new DesktopConnection({
    directory, apiUrl: origin, webUrl: origin, name: 'Fixture Desktop', release: 'fixture',
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value), async decrypt(bytes) {
      entered(); await held; return bytes.toString();
    } },
    openBrowser: async () => assert.fail('Unexpected browser open'), emit: event => events.push(event),
  });
  const startup = connection.start();
  try {
    await Promise.race([decrypting, startup.then(() => assert.fail('Startup settled before decryption'))]);
    connection.close();
    release();
    await startup;
    assert.deepEqual(network, []);
    assert.deepEqual(events, []);
    assert.equal(connection.client, undefined);
    assert.equal(connection.view.auth, 'signed-out');
  } finally {
    connection.close(); release(); await startup.catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('closing during device registration prevents the follow-up roster fetch', { timeout: 5000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lucidity-desktop-closed-roster-'));
  const origin = 'https://offline.invalid';
  const connection = new DesktopConnection({
    directory, apiUrl: origin, webUrl: origin, name: 'Fixture Desktop',
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async bytes => bytes.toString() },
    openBrowser: async () => assert.fail('Unexpected browser open'), emit: () => assert.fail('Unexpected connection event'),
  });
  let entered!: () => void, release!: () => void;
  const registering = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(connection.devices, 'register', async () => { entered(); await held; });
  const list = t.mock.method(connection.devices, 'list', () => assert.fail('Unexpected roster fetch'));
  const request = connection.listDevices();
  const rejected = assert.rejects(request, /connection is closed/);
  try {
    await Promise.race([registering, rejected.then(() => assert.fail('Request settled before registration'))]);
    connection.close();
    release(); await rejected;
    assert.equal(list.mock.callCount(), 0);
  } finally {
    connection.close(); release(); await rejected.catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('desktop main signs in through the browser and joins only as a UI client', { timeout: 10000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lucidity-desktop-connection-'));
  const account = { id: randomUUID(), name: 'Fixture', email: 'fixture@example.com' };
  const events: HostEvent[] = [], urls: string[] = [];
  const handshakes: { role: string | null; auth: string; takeover: boolean; proof?: string }[] = [];
  const frames: Record<string, unknown>[] = [];
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url?.endsWith('/begin')) response.end(JSON.stringify({ id: randomUUID(), code: 'A'.repeat(24), expiresAt: new Date(Date.now() + 60_000).toISOString() }));
    else if (request.url?.endsWith('/poll')) response.end(JSON.stringify({ status: 'approved' }));
    else if (request.url === '/api/users/me') response.end(JSON.stringify(account));
    else response.end(JSON.stringify({ ok: true }));
    request.resume();
  });
  const wss = new WebSocketServer({ server });
  wss.on('connection', (socket, request) => {
    const url = new URL(request.url!, 'http://fixture');
    assert.equal(url.searchParams.get('control'), 'automatic');
    const proof = request.headers['x-lucidity-installation-proof']?.toString();
    if (proof) assert.equal(url.href.includes(proof), false);
    handshakes.push({ role: url.searchParams.get('role'), auth: request.headers.authorization ?? '', takeover: url.searchParams.get('takeover') === '1', proof });
    socket.on('message', (raw) => frames.push(JSON.parse(raw.toString())));
    socket.send(JSON.stringify({ type: 'presence', daemonConnected: true, readOnly: url.searchParams.get('takeover') !== '1',
      computer: { id: 'existing-computer', name: 'Paired Mac', pairedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') assert.fail('Expected a TCP port');
  const origin = `http://127.0.0.1:${address.port}`;
  const connection = new DesktopConnection({ directory, apiUrl: origin, webUrl: origin, name: 'Fixture desktop',
    // OS encryption is injected here. auth.test.ts separately exercises encrypted
    // persistence; this fixture tests HTTP, socket credentials and main's lifecycle.
    encryption: { available: async () => true, encrypt: async (value) => Buffer.from(value).reverse(), decrypt: async (value) => Buffer.from(value).reverse().toString() },
    openBrowser: async (url) => { urls.push(url); }, emit: (event) => events.push(event),
  });
  const until = async (condition: () => boolean) => {
    for (let i = 0; i < 200; i++) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('Connection did not become ready');
  };
  try {
    await connection.start();
    assert.equal(connection.view.auth, 'signed-out');
    await connection.signIn();
    assert.equal(new URL(urls[0]!).pathname, '/connect-computer');
    await connection.auth.checkApproval();
    await until(() => Boolean(connection.view.presence));
    assert.equal(connection.view.account?.id, account.id);
    assert.equal(connection.view.presence?.computer?.id, 'existing-computer');
    assert.equal(connection.view.presence?.readOnly, true);
    const [observer] = wss.clients;
    assert.ok(observer);
    const publishMemory = (computerId: string, checking: unknown) => observer.send(JSON.stringify({
      kind: 'memory-activity', computerId, checking, extra: 'private fixture detail',
    }));
    const memoryEvents = () => events.filter(event => event.type === 'memoryActivity');
    publishMemory('old-computer', true);
    publishMemory('existing-computer', 'true');
    publishMemory('existing-computer', true);
    await until(() => memoryEvents().length > 0);
    assert.deepEqual(memoryEvents(), [{ type: 'memoryActivity', checking: true }]);
    publishMemory('existing-computer', false);
    await until(() => memoryEvents().length === 2);
    assert.equal(memoryEvents()[1]?.checking, false);
    publishMemory('existing-computer', true);
    await until(() => memoryEvents().length === 3);
    const uploadScope = connection['localAttachmentIdentity']();
    assert.ok(uploadScope);
    const duringReconnect: (string | undefined)[] = [];
    const stopRecording = connection.subscribe(event => {
      if (event.type === 'connection' && !event.presence) {
        duringReconnect.push(connection['localAttachmentIdentity']());
      }
    });
    connection.takeControl();
    await until(() => connection.view.presence?.readOnly === false);
    stopRecording();
    assert.ok(duringReconnect.length);
    assert.ok(duringReconnect.every(scope => scope === uploadScope), 'the same account and computer retain their upload scope');
    assert.equal(memoryEvents().at(-1)?.checking, false, 'reconnecting clears ephemeral lookup activity');
    assert.deepEqual(handshakes.map(({ role, takeover }) => ({ role, takeover })), [
      { role: 'phone', takeover: false }, { role: 'phone', takeover: true },
    ]);
    assert.ok(handshakes.every((entry) => entry.auth.startsWith('Bearer luc_pc_')));
    const proof = handshakes[0]?.proof;
    assert.match(proof ?? '', /^[a-f0-9]{64}$/);
    assert.ok(handshakes.every(entry => entry.proof === proof));
    assert.equal(JSON.stringify(events).includes(proof!), false);
    assert.equal(JSON.stringify(events).includes(handshakes[0]!.auth.slice(7)), false);
    assert.equal(frames.some((frame) => frame.type === 'computer_hello'), false);
    await connection.signOut();
    assert.equal(connection.view.auth, 'signed-out');
    assert.equal(connection.client, undefined);
    assert.equal(connection['localAttachmentIdentity'](), undefined);
    assert.equal(frames.some((frame) => frame.kind === 'cancel'), false, 'sign out does not stop daemon work');
  } finally {
    connection.close();
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

test('saved same-Mac offers are removed at startup unless keeping is on', { timeout: 5000 }, async t => {
  for (const keeping of [false, true]) await t.test(keeping ? 'keeping on' : 'keeping off', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'lucidity-desktop-kept-'));
    const saved = path.join(directory, 'host-write.enc');
    await writeFile(saved, 'saved earlier', { mode: 0o600 });
    const connection = new DesktopConnection({
      directory, apiUrl: 'https://offline.invalid', webUrl: 'https://offline.invalid', name: 'Fixture Desktop', release: 'fixture',
      hostWriteDirectory: path.join(directory, 'offline-writes'), keepHostWrites: keeping,
      encryption: { available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async bytes => bytes.toString() },
      openBrowser: async () => assert.fail('Unexpected browser open'), emit: () => {},
    });
    try {
      for (let i = 0; i < 100 && await access(saved).then(() => true, () => false); i++)
        await new Promise(resolve => setTimeout(resolve, 5));
      assert.equal(await access(saved).then(() => true, () => false), keeping);
    } finally {
      connection.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

