import test, { before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { serve, type ServerType } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { WebSocket } from 'ws';
import { createError } from '../lib/errors.js';
import { createRoomHandler, type RoomAuthenticator } from './index.js';
import { reserveComputerSetup } from './computerSetupGate.js';
import { verifiedRoomDevice } from './codeController.js';
import { createUpdateHandler, hostReadUpdateReady } from './updates.js';
import { disconnectCredential } from './credentialSockets.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Computer } from '@lucidity/shared';
import { RoomClient, type RoomFrame } from '@lucidity/shared/room-client';
import { CODE_TURN_TRACE_PREFIX, createCodeTurnTrace, type CodeTurnTraceRecord, ComputerPresenceSchema, describeRelayCapabilities, relayHandlesTokens, RelayCodeControllerSchema } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
const savedComputers = new Map<string, Computer>();
const computers = {
  get: async (userId: string) => savedComputers.get(userId) ?? null,
  observe: async (userId: string, id: string, name: string) => {
    const old = savedComputers.get(userId);
    const now = new Date().toISOString();
    const computer = {
      id,
      name,
      pairedAt: old?.id === id ? old.pairedAt : now,
      lastSeenAt: now,
    };
    savedComputers.set(userId, computer);
    return computer;
  },
};

/**
 * Drives the REAL room endpoint over actual WebSockets — upgrade, onOpen/
 * onMessage/onClose, the registry — with only auth stubbed (the DI seam). The
 * stub resolves the userId from a `?userId=` query param so two clients can pair.
 */

const progressAlerts: { account: string; computer: string; frame: unknown }[] = [];
const relayTraceLines: string[] = [];
let relayTick = 0;
const relayTrace = createCodeTurnTrace('relay', true, {
  now: () => relayTick++,
  write: line => relayTraceLines.push(line),
});
let server: ServerType;
let port: number;
const group = randomUUID();

before(async () => {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  const fakeAuth = async (c: {
    req: { query: (k: string) => string | undefined };
  }) => {
    const id = c.req.query('userId');
    if (id === 'revoked-during-auth')
      disconnectCredential(
        createHash('sha256').update('luc_pc_racing').digest('hex'),
      );
    return id ? { id } : null;
  };
  app.get(
    '/api/room',
    createRoomHandler(upgradeWebSocket, fakeAuth as never, computers, {
      async receive(account, computer, frame) { progressAlerts.push({ account, computer, frame }); },
    }, undefined, undefined, relayTrace),
  );
  const codeAuth: RoomAuthenticator = async c => {
    const id = c.req.query('userId');
    if (!id) return null;
    const credential = c.req.header('Authorization');
    if (credential === 'fixture-daemon') return { id, principal: 'paired-host', verifiedCodeHost: 'paired' };
    if (credential === 'fixture-access') return { id, principal: 'verified-access', verifiedCodeDevice: group };
    return { id, principal: 'unverified-access' };
  };
  const ready = () => true;
  app.get('/api/code-controller', createRoomHandler(upgradeWebSocket, codeAuth, computers,
    undefined, undefined, undefined, undefined, { enabled: true, ready }));
  app.get('/api/code-controller-disabled', createRoomHandler(upgradeWebSocket, codeAuth, computers,
    undefined, undefined, undefined, undefined, { enabled: false, ready }));
  app.get('/api/code-controller-compat', createRoomHandler(upgradeWebSocket, codeAuth, computers,
    undefined, undefined, undefined, undefined, { enabled: true, ready: hostReadUpdateReady }));
  app.get('/api/code-controller-updates', createUpdateHandler(upgradeWebSocket, codeAuth, computers));

  port = await new Promise<number>((resolve) => {
    server = serve(
      { fetch: app.fetch, hostname: '127.0.0.1', port: 0 },
      (info) => resolve(info.port),
    );
    injectWebSocket(server);
  });
});

after(() => {
  server?.close();
});

function connect(
  role: 'phone' | 'daemon',
  userId: string,
  device?: { id: string; takeover?: boolean; observe?: boolean; explicitControl?: boolean; automaticControl?: boolean; routed?: boolean; expanded?: boolean; name?: string; kind?: string; localComputerId?: string },
  key?: string,
) {
  const q = device
    ? `&device=${device.id}${device.routed ? '&registration=routed' : ''}${device.expanded ? '&features=expanded' : ''}${device.takeover ? '&takeover=1' : ''}${device.observe ? '&observe=1' : ''}${device.explicitControl ? '&control=explicit' : ''}${device.automaticControl ? '&control=automatic' : ''}${device.name ? `&deviceName=${encodeURIComponent(device.name)}&deviceKind=${device.kind}` : ''}`
    : '';
  const ws = new WebSocket(
    `ws://127.0.0.1:${port}/api/room?role=${role}&userId=${userId}${q}${device?.localComputerId ? `&localComputerId=${encodeURIComponent(device.localComputerId)}` : ''}`,
    key ? { headers: { Authorization: `Bearer ${key}` } } : undefined,
  );
  const inbox: string[] = [];
  ws.on('message', (d) => inbox.push(d.toString()));
  const open = new Promise<void>((res, rej) => {
    ws.on('open', () => res());
    ws.on('error', rej);
  });
  const closed = new Promise<number>((res) =>
    ws.on('close', (code) => res(code)),
  );
  return { ws, inbox, open, closed };
}

test('controller identities require the registered installation proof and use the server-issued device group', () => {
  const proof = 'a'.repeat(64);
  const row = { principal: 'verified', role: 'access', authKind: 'credential', installationId: 'phone',
    installationGroupId: group, installationProofHash: createHash('sha256').update(proof).digest('hex'), revokedAt: null };
  assert.equal(verifiedRoomDevice(row, 'verified', 'access', 'phone', proof), group);
  assert.equal(verifiedRoomDevice(row, 'other', 'access', 'phone', proof), undefined);
  assert.equal(verifiedRoomDevice(row, 'verified', 'access', 'phone', 'b'.repeat(64)), undefined);
  assert.equal(verifiedRoomDevice(row, 'verified', 'access', 'other-id', proof), undefined);
  assert.equal(verifiedRoomDevice({ ...row, revokedAt: new Date() }, 'verified', 'access', 'phone', proof), undefined);
  assert.equal(verifiedRoomDevice({ ...row, authKind: 'api-key' }, 'verified', 'access', 'phone', proof), undefined);
});

test('opted-in room publishes verified controller transitions only to the registered daemon', async t => {
  for (const [name, enabled, hostVerified] of [
    ['disabled', false, true], ['unverified host', true, false], ['enabled', true, true],
  ] as const) {
    await t.test(name, async sub => {
      const userId = randomUUID(), nonce = randomUUID();
      const open = (params: Record<string, string>, credential: string) => {
        const path = enabled ? 'code-controller' : 'code-controller-disabled';
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/${path}?${new URLSearchParams({ userId, ...params })}`,
          { headers: { Authorization: credential } });
        const frames: Array<{ type?: string; t?: string }> = [];
        ws.on('message', raw => frames.push(JSON.parse(raw.toString())));
        sub.after(() => ws.terminate());
        const send = (data: unknown) => ws.send(JSON.stringify(data));
        return { ws, send, frames, open: new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); }) };
      };
      const daemon = open({ role: 'daemon', device: 'paired', registration: 'routed', codeController: '1' },
        hostVerified ? 'fixture-daemon' : 'fixture-unverified-host');
      const first = open({ role: 'phone', device: 'verified-phone', release: 'fixture-release', control: 'automatic' }, 'fixture-access');
      const second = open({ role: 'phone', device: 'unverified-phone', control: 'automatic' }, 'fixture-unverified');
      await Promise.all([daemon.open, first.open, second.open]);
      const hello = registration('paired');
      daemon.send({ ...hello, runtime: { ...hello.runtime, managedUpdates: 1, appVersion: '0.18.0' } });
      daemon.send({ type: 'daemon_update_probe', protocol: 1, version: '0.18.0', nonce });
      const state = () => daemon.frames.filter(value => value.type === 'relay_code_controller')
        .map(value => RelayCodeControllerSchema.parse(value));
      await waitFor(() => daemon.frames.some(frame => frame.type === 'daemon_update_ready'));
      if (!enabled || !hostVerified) {
        assert.deepEqual(state(), []);
        return;
      }
      await waitFor(() => state().length === 1);
      assert.equal(state()[0]?.controller, null);
      first.send({ type: 'client_activity', state: 'input' });
      await waitFor(() => state().length === 2);
      assert.equal(state()[1]?.controller?.deviceId, group);
      assert.equal(state()[1]?.nonce, nonce);
      second.send({ type: 'client_activity', state: 'input' });
      await waitFor(() => state().length === 3);
      assert.equal(state()[2]?.controller, null);
      second.send({ ...state()[1], sequence: 100 });
      second.send({ t: 'ka' });
      await waitFor(() => second.frames.some(value => value.t === 'kb'));
      first.send({ type: 'client_activity', state: 'input' });
      await waitFor(() => state().length >= 4);
      assert.deepEqual(state().map(value => value.sequence), [1, 2, 3, 4]);
      assert.notEqual(state()[3]?.controller?.generation, state()[1]?.controller?.generation);
      assert.ok([...first.frames, ...second.frames].every(value => value.type !== 'relay_code_controller'));
      const completePairing = reserveComputerSetup(userId)!;
      await waitFor(() => state().length === 5);
      assert.equal(state()[4]?.controller, null);
      completePairing(true);
      await waitFor(() => state().length === 6);
      assert.equal(state()[5]?.controller, null);
      daemon.ws.pong();
      daemon.send({ type: 'daemon_update_probe', protocol: 1, version: '0.18.0', nonce });
      await waitFor(() => daemon.frames.filter(frame => frame.type === 'daemon_update_ready').length === 2);
      assert.equal(state().length, 6, 'a committed re-pair retires the old registered link');
    });
  }
});

async function controllerCompatibilityFixture(t: TestContext) {
  const userId = randomUUID(), version = '0.18.0', otherVersion = '0.18.1';
  const device = 'verified-phone', release = 'fixture-release';
  const open = (path: string, params: Record<string, string>, credential: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/${path}?${new URLSearchParams({ userId, ...params })}`,
      { headers: { Authorization: credential } });
    t.after(() => ws.terminate());
    const frames: Array<{ type?: string; t?: string; nonce?: string }> = [];
    ws.on('message', raw => frames.push(JSON.parse(raw.toString())));
    return { ws, open: once(ws, 'open'), frames, send: (frame: unknown) => ws.send(JSON.stringify(frame)) };
  };
  await computers.observe(userId, 'paired', 'Fixture computer');
  const supervisor = open('code-controller-updates', { role: 'supervisor', device: 'paired', protocol: '1' }, 'Bearer luc_pc_fixture');
  const phone = open('code-controller-compat', { role: 'phone', device, release }, 'fixture-access');
  await Promise.all([supervisor.open, phone.open]);
  const approve = async (installedVersion: string) => {
    supervisor.send({ type: 'update_status', protocol: 1, status: { protocol: 1, installedVersion, phase: 'current', required: false },
      devices: [{ deviceId: device, releaseId: release, protocol: 1, state: 'ready' }] });
    await waitFor(() => hostReadUpdateReady(userId, 'paired', device, release, installedVersion, 1));
  };
  const daemon = async () => {
    const peer = open('code-controller-compat', { role: 'daemon', device: 'paired', registration: 'routed', codeController: '1' }, 'fixture-daemon');
    await peer.open;
    const state = () => peer.frames.filter(frame => frame.type === 'relay_code_controller')
      .map(frame => RelayCodeControllerSchema.parse(frame));
    const hello = (appVersion: string | undefined, managedUpdates = 1, protocol = 1) => {
      const frame = registration('paired');
      peer.send({ ...frame, runtime: { ...frame.runtime, managedUpdates: managedUpdates || undefined, protocol, appVersion } });
    };
    const probe = async (requestedVersion = version, nonce = randomUUID()) => {
      const ready = () => peer.frames.filter(frame => frame.type === 'daemon_update_ready' && frame.nonce === nonce).length;
      const before = ready();
      peer.send({ type: 'daemon_update_probe', protocol: 1, version: requestedVersion, nonce });
      await waitFor(() => ready() > before);
      return nonce;
    };
    const pong = async () => {
      const replies = () => peer.frames.filter(frame => frame.t === 'kb').length;
      const before = replies();
      peer.ws.pong();
      peer.send({ t: 'ka' });
      await waitFor(() => replies() > before);
    };
    return { ...peer, state, hello, probe, pong };
  };
  return { daemon, approve, version, otherVersion };
}

test('controller negotiation requires the supervisor to approve the probe version', async t => {
  const { daemon, approve, version, otherVersion } = await controllerCompatibilityFixture(t);
  await approve(otherVersion);
  const peer = await daemon();
  peer.hello(version);
  const nonce = await peer.probe();
  assert.equal(peer.state().at(-1)?.controller, null, 'device readiness for a different daemon version gives no authority');
  await approve(version);
  await peer.pong();
  const grant = peer.state().at(-1);
  assert.equal(grant?.nonce, nonce);
  assert.equal(grant?.controller?.deviceId, group);
});

test('supervisor-only version change revokes controller authority on pong', async t => {
  const { daemon, approve, version, otherVersion } = await controllerCompatibilityFixture(t);
  await approve(version);
  const peer = await daemon();
  peer.hello(version);
  await peer.probe();
  assert.equal(peer.state().at(-1)?.controller?.deviceId, group);
  await approve(otherVersion);
  await peer.pong();
  assert.equal(peer.state().at(-1)?.controller, null);
});

test('incompatible hello retires controller authority until a fresh compatible socket registers', async t => {
  for (const change of ['missing version', 'changed version', 'unmanaged', 'different protocol'] as const) {
    await t.test(change, async sub => {
      const { daemon, approve, version, otherVersion } = await controllerCompatibilityFixture(sub);
      await approve(version);
      const peer = await daemon();
      peer.hello(version);
      const oldNonce = await peer.probe();
      assert.equal(peer.state().at(-1)?.controller?.deviceId, group);
      const activeSequence = peer.state().at(-1)!.sequence;
      peer.hello(change === 'missing version' ? undefined : change === 'changed version' ? otherVersion : version,
        change === 'unmanaged' ? 0 : 1, change === 'different protocol' ? 2 : 1);
      await waitFor(() => (peer.state().at(-1)?.sequence ?? 0) > activeSequence, 3000, 'hello revocation before pong');
      assert.equal(peer.state().at(-1)?.controller, null);
      const retired = peer.state();
      peer.hello(version);
      await peer.probe(version, oldNonce);
      await peer.pong();
      assert.deepEqual(peer.state(), retired, 'a retired socket cannot refresh its old controller observation');
      const closed = once(peer.ws, 'close');
      peer.ws.close();
      await closed;

      const replacement = await daemon();
      replacement.hello(version);
      const freshNonce = await replacement.probe();
      assert.notEqual(freshNonce, oldNonce);
      assert.equal(replacement.state().at(-1)?.nonce, freshNonce);
      assert.equal(replacement.state().at(-1)?.controller?.deviceId, group);
    });
  }
});

test('presence tells apps what this relay accepts, on join and on later pushes', async t => {
  const phone = connect('phone', 'relay-capabilities');
  const daemon = connect('daemon', 'relay-capabilities');
  t.after(() => { phone.ws.close(); daemon.ws.close(); });
  await Promise.all([phone.open, daemon.open]);
  const presences = () => phone.inbox.map(frame => JSON.parse(frame)).filter(frame => frame.type === 'presence');
  await waitFor(() => presences().length >= 2);
  const relay = describeRelayCapabilities();
  for (const presence of presences()) assert.deepEqual(presence.relay, relay);
  // The apps decide what to offer from it: this relay keeps the token commands and `method`.
  assert.equal(relayHandlesTokens(presences()[0].relay), true);
});

test('presence identifies the controller and broadcasts an observer rename without taking control', async t => {
  const mac = connect('phone', 'named-devices', { id: 'mac', name: 'Mac mini', kind: 'desktop', localComputerId: 'mac-service' });
  await mac.open;
  const ipad = connect('phone', 'named-devices', { id: 'ipad', name: 'iPad', kind: 'tablet', observe: true });
  const daemon = connect('daemon', 'named-devices');
  t.after(() => { mac.ws.close(); ipad.ws.close(); daemon.ws.close(); });
  await Promise.all([ipad.open, daemon.open]);
  const presence = (peer: typeof mac) => peer.inbox.map(frame => JSON.parse(frame)).filter(frame => frame.type === 'presence').at(-1);
  await waitFor(() => presence(mac)?.devices?.length === 2);
  assert.equal(presence(ipad).controllerId, 'mac');
  assert.equal(presence(ipad).deviceId, 'ipad');
  assert.equal(presence(ipad).readOnly, true);
  assert.equal(presence(ipad).devices.find((d: {id: string}) => d.id === 'mac').localComputerId, 'mac-service');
  ipad.ws.send(JSON.stringify({ type: 'client_hello', id: 'mac', name: 'Travel iPad', kind: 'tablet' }));
  await waitFor(() => presence(mac)?.devices?.find((d: {id: string}) => d.id === 'ipad')?.name === 'Travel iPad');
  assert.equal(presence(mac).devices.find((d: {id: string}) => d.id === 'mac').name, 'Mac mini');
  assert.equal(presence(mac).controllerId, 'mac');
  assert.equal(daemon.inbox.some(frame => frame.includes('client_hello')), false);
  mac.ws.send(JSON.stringify({ type: 'client_hello', name: 'Mac mini', kind: 'desktop', localComputerId: 'new-service' }));
  await waitFor(() => presence(ipad)?.devices?.find((d: {id: string}) => d.id === 'mac')?.localComputerId === 'new-service');
  assert.equal(presence(ipad).controllerId, 'mac', 'display association never transfers control');
  mac.ws.send(JSON.stringify({ type: 'client_hello', name: 'Mac mini', kind: 'desktop' }));
  await waitFor(() => !presence(ipad)?.devices?.find((d: {id: string}) => d.id === 'mac')?.localComputerId);
  ipad.ws.close();
  await waitFor(() => presence(mac)?.devices?.find((d: {id: string}) => d.id === 'ipad')?.connected === false);
});

test('computer credential forwards the first frame and revocation closes only its socket', async () => {
  const key = 'luc_pc_socket_test';
  const phone = connect('phone', 'credential-owner');
  await phone.open;
  const other = connect(
    'daemon',
    'other-credential-owner',
    undefined,
    'luc_pc_other',
  );
  await other.open;
  const daemon = connect('daemon', 'credential-owner', undefined, key);
  daemon.ws.on('open', () => daemon.ws.send('first-frame'));
  await daemon.open;
  await waitFor(() => phone.inbox.includes('first-frame'));
  disconnectCredential(createHash('sha256').update(key).digest('hex'));
  assert.equal(await daemon.closed, 4401);
  assert.equal(other.ws.readyState, WebSocket.OPEN);
  assert.equal(phone.ws.readyState, WebSocket.OPEN);
  phone.ws.close();
  other.ws.close();
});

test('revocation during authentication rejects the stale handshake', async () => {
  const daemon = connect(
    'daemon',
    'revoked-during-auth',
    undefined,
    'luc_pc_racing',
  );
  await daemon.open;
  assert.equal(await daemon.closed, 4401);
});

function waitFor(cond: () => boolean, ms = 3000, label = '') {
  return new Promise<void>((resolve, reject) => {
    const start = Date.now();
    const t = setInterval(() => {
      if (cond()) {
        clearInterval(t);
        resolve();
      } else if (Date.now() - start > ms) {
        clearInterval(t);
        reject(new Error(`timeout: ${label}`));
      }
    }, 25);
  });
}

test('oversized daemon announcements keep legacy presence valid and automatic commands routable', async t => {
  const user = 'expanded-computer-features';
  const daemon = connect('daemon', user);
  const phone = connect('phone', user, { id: 'phone', automaticControl: true });
  t.after(() => { daemon.ws.terminate(); phone.ws.terminate(); });
  await Promise.all([daemon.open, phone.open]);
  const modern = connect('phone', user, { id: 'desktop', automaticControl: true, expanded: true });
  t.after(() => modern.ws.terminate());
  await modern.open;
  const presence = (peer: typeof phone) => peer.inbox.map(raw => JSON.parse(raw)).filter(frame => frame.type === 'presence').at(-1);
  // Escaped names also cross the old 32 KiB control-frame parsing threshold.
  const future = Array.from({ length: 256 }, (_, i) => 'future-' + i + '\u0001'.repeat(24));
  const olderFeatures = ['ask', 'code', 'workspaces', 'setConfig'];
  const features = ['account-usage', ...future, ...olderFeatures, 'attachment-peer', 'desktop-navigation'];
  for (const advertised of [olderFeatures, features, olderFeatures]) {
    daemon.ws.send(JSON.stringify(registration('computer', advertised)));
    await waitFor(() => presence(modern)?.runtime?.features.length === advertised.length &&
      presence(phone)?.computer?.id === 'computer' && !!presence(phone)?.runtime);
    assert.deepEqual(ComputerPresenceSchema.parse(presence(modern)).runtime?.features, advertised);
    assert.deepEqual(ComputerPresenceSchema.parse(presence(phone)).runtime?.features, olderFeatures);
    for (const peer of [phone, modern]) {
      const request = { id: uuidv7(), kind: 'workspaces', command: { action: 'list' } };
      peer.ws.send(JSON.stringify({ type: 'client_command', computerId: 'computer', request }));
      await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === request.id));
    }
  }
});

test('automatic clients share live output and act on the first click without reconnecting', async t => {
  const user = 'automatic-interaction';
  const daemon = connect('daemon', user);
  const mac = connect('phone', user, { id: 'mac', automaticControl: true, name: 'Fixture Desktop', kind: 'desktop' });
  const phone = connect('phone', user, { id: 'phone', automaticControl: true });
  t.after(() => { daemon.ws.terminate(); mac.ws.terminate(); phone.ws.terminate(); });
  await Promise.all([daemon.open, mac.open, phone.open]);
  const health = { auth: 'authenticated', allowance: 'unknown' };
  daemon.ws.send(JSON.stringify({ type: 'computer_hello', id: 'computer', name: 'Mac', runtime: {
    protocol: 1, features: ['workspaces', 'workspace-io'], permissions: ['coding'],
    providers: { claude: health, codex: health }, defaults: { chat: 'claude', code: 'claude' },
  } }));
  const presence = (peer: typeof mac) => peer.inbox.map(raw => JSON.parse(raw)).filter(f => f.type === 'presence').at(-1);
  await waitFor(() => presence(mac)?.computer?.id === 'computer' && presence(phone)?.computer?.id === 'computer');
  mac.ws.send(JSON.stringify({ type: 'client_activity', state: 'input' }));
  await waitFor(() => presence(phone)?.controllerId === 'mac');
  const firstRevision = presence(phone).controlRevision;
  assert.equal(presence(mac).guardedCodeSend, 1);
  assert.equal(presence(mac).guardedFileUpload, 1);
  const savedCode = { id: uuidv7(), kind: 'code', mode: 'in-place', repoId: 'repo', prompt: 'Saved message' };
  const sendSaved = (peer: typeof mac, id: string, revision: number) => peer.ws.send(JSON.stringify({
    type: 'client_command', computerId: 'computer', revision, claimAttention: false, request: { ...savedCode, id },
  }));
  sendSaved(phone, savedCode.id, firstRevision);
  await waitFor(() => phone.inbox.some(raw => JSON.parse(raw).requestId === savedCode.id && JSON.parse(raw).code === 'interaction_changed'));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === savedCode.id), false);
  const allowedId = uuidv7();
  sendSaved(mac, allowedId, firstRevision);
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === allowedId));
  const fileId = uuidv7();
  const uploadChunk = (peer: typeof mac, revision: number, offset: number) => {
    const request = { id: uuidv7(), kind: 'file-upload', command: { action: 'chunk', fileId, offset, base64: 'eA==' } };
    peer.ws.send(JSON.stringify({ type: 'client_command', computerId: 'computer', revision, claimAttention: false, request }));
    return request.id;
  };
  const firstChunk = uploadChunk(mac, firstRevision, 0);
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === firstChunk));
  phone.ws.send(JSON.stringify({ type: 'client_activity', state: 'foreground' }));
  const list = { id: uuidv7(), kind: 'workspaces', command: { action: 'list' } };
  phone.ws.send(JSON.stringify(list));
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === list.id));
  assert.equal(presence(phone).controllerId, 'mac');
  assert.equal(presence(phone).readOnly, false);
  const diagnostic = { id: uuidv7(), kind: 'incident', ledger: [] };
  phone.ws.send(JSON.stringify({ type: 'client_command', computerId: 'computer', claimAttention: false, request: diagnostic }));
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === diagnostic.id));
  assert.equal(presence(phone).controllerId, 'mac', 'background diagnostics do not claim attention');
  const frame = JSON.stringify({ type: 'delta', requestId: uuidv7(), seq: 1, text: 'Same live answer' });
  daemon.ws.send(frame);
  await waitFor(() => mac.inbox.includes(frame) && phone.inbox.includes(frame));
  const create = { id: uuidv7(), kind: 'workspaces', command: { action: 'create', repoId: 'repo', workerId: uuidv7() } };
  phone.ws.send(JSON.stringify({ type: 'client_command', computerId: 'computer', revision: firstRevision, request: create }));
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === create.id));
  await waitFor(() => presence(mac)?.controllerId === 'phone');
  const staleChunk = uploadChunk(mac, firstRevision, 1);
  await waitFor(() => mac.inbox.some(raw => JSON.parse(raw).requestId === staleChunk && JSON.parse(raw).code === 'interaction_changed'));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === staleChunk), false);
  assert.equal(presence(mac).controllerId, 'phone');
  const staleTenure = uploadChunk(phone, firstRevision, 1);
  await waitFor(() => phone.inbox.some(raw => JSON.parse(raw).requestId === staleTenure && JSON.parse(raw).code === 'interaction_changed'));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === staleTenure), false);
  const staleCode = uuidv7();
  sendSaved(phone, staleCode, firstRevision);
  await waitFor(() => phone.inbox.some(raw => JSON.parse(raw).requestId === staleCode && JSON.parse(raw).code === 'interaction_changed'));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === staleCode), false);
  assert.equal(daemon.inbox.filter(raw => JSON.parse(raw).id === create.id).length, 1);
  assert.equal(mac.ws.readyState, WebSocket.OPEN); assert.equal(phone.ws.readyState, WebSocket.OPEN);
  const stale = { id: uuidv7(), kind: 'workspace-io', command: { repoId: 'repo', checkout: true,
    operation: { action: 'terminalWrite', terminalId: 'terminal', generation: 'generation', data: 'dangerous\n' } } };
  mac.ws.send(JSON.stringify({ type: 'client_command', computerId: 'computer', revision: firstRevision, request: stale }));
  await waitFor(() => mac.inbox.some(raw => JSON.parse(raw).requestId === stale.id));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === stale.id), false);
  const ownInput = { ...stale, id: uuidv7() };
  phone.ws.send(JSON.stringify({ type: 'client_command', computerId: 'computer', revision: firstRevision, request: ownInput }));
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === ownInput.id));
  // The current device can type immediately, before its new revision returns over the network.
  const code = { id: uuidv7(), kind: 'code', repoId: 'repo', stream: true, queue: true, prompt: 'Synthetic turn' };
  mac.ws.send(JSON.stringify({ type: 'client_command', computerId: 'old-computer', request: code }));
  await waitFor(() => mac.inbox.some(raw => JSON.parse(raw).requestId === code.id));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === code.id), false);
  mac.ws.send(JSON.stringify({ type: 'client_command', computerId: 'computer', request: code }));
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === code.id));
  assert.deepEqual(daemon.inbox.map(raw => JSON.parse(raw)).filter(request => request.id === code.id),
    [{ ...code, senderKind: 'human' }]);
  const traced = relayTraceLines.map(line => JSON.parse(line.slice(CODE_TURN_TRACE_PREFIX.length)) as CodeTurnTraceRecord)
    .filter(row => row.requestId === code.id);
  const clock = traced[0]?.process;
  assert.match(clock ?? '', /^relay\//);
  assert.deepEqual(traced.map(({ stage, attempt }) => [stage, attempt]), [
    ['relay_received', 1], ['relay_unrouted', 1], ['relay_received', 2], ['relay_forwarded', 2],
  ]);
  assert.ok(traced.every((row, i) => row.process === clock &&
    (i === 0 || row.monotonicMs > traced[i - 1]!.monotonicMs)));
  const fields = ['attempt', 'monotonicMs', 'process', 'requestId', 'stage'];
  for (const row of traced) assert.deepEqual(Object.keys(row).sort(), fields);
});

test('desktop observes, takes control and recovers output without resending work', { timeout: 10000 }, async (t) => {
  const user = 'desktop-continuity', turnId = uuidv7();
  const daemon = connect('daemon', user);
  await daemon.open;
  t.after(() => daemon.ws.close());
  const saved: RoomFrame[] = [];
  const requests: RoomFrame[] = [];
  daemon.ws.on('message', (raw) => {
    const req = JSON.parse(raw.toString());
    requests.push(req);
    if (req.kind === 'pull')
      for (const frame of saved.filter((entry) => Number(entry.seq) > req.sinceSeq)) daemon.ws.send(JSON.stringify(frame));
    if (req.kind === 'workspaces') daemon.ws.send(JSON.stringify({
      requestId: req.id, kind: 'workspaces', snapshot: { workers: [], runs: [
        { requestId: turnId, prompt: 'Continue this workspace', frames: saved, terminated: false },
      ] },
    }));
  });
  const makeClient = (device: string) => {
    const sockets: WebSocket[] = [], frames: RoomFrame[] = [];
    const client = new RoomClient({
      url: `ws://127.0.0.1:${port}/api/room?userId=${user}`, deviceId: device,
      requestId: uuidv7, retryMs: 10,
      socket(url) { const socket = new WebSocket(url); sockets.push(socket); return socket; },
    });
    client.subscribe((event) => { if (event.type === 'frame') frames.push(event.frame); });
    t.after(() => client.close());
    client.start();
    return { client, sockets, frames };
  };
  const mobile = makeClient('mobile');
  await waitFor(() => mobile.client.presence?.readOnly === false);
  mobile.client.watchTurn(turnId, 0, false);
  mobile.client.send({ id: turnId, kind: 'code', repoId: 'repo', prompt: 'Continue this workspace', stream: true });
  await waitFor(() => requests.some((req) => req.id === turnId));
  assert.equal(requests.some((req) => req.kind === 'pull' && req.targetId === turnId), false, 'a new turn is watched without pulling before acceptance');
  saved.push({ requestId: turnId, type: 'accepted', seq: 1 }, { requestId: turnId, type: 'delta', seq: 2, text: 'Working' });
  for (const frame of saved) daemon.ws.send(JSON.stringify(frame));
  const desktop = makeClient('desktop');
  await waitFor(() => desktop.client.presence?.readOnly === true);
  const history = await desktop.client.request({ id: uuidv7(), kind: 'workspaces', command: { action: 'history', repoId: 'repo', checkout: true } });
  assert.equal(history.kind, 'workspaces');
  if (history.kind === 'workspaces') assert.equal(history.snapshot.runs?.[0]?.prompt, 'Continue this workspace');
  desktop.client.watchTurn(turnId, 2);
  desktop.client.takeControl();
  await waitFor(() => desktop.client.presence?.readOnly === false && mobile.client.presence?.readOnly === true);
  desktop.sockets.at(-1)!.terminate();
  saved.push({ requestId: turnId, type: 'delta', seq: 3, text: ' after reconnect' });
  await waitFor(() => desktop.frames.some((frame) => frame.seq === 3));
  assert.equal(desktop.client.presence?.readOnly, false, 'the same device retains control across its own reconnect');
  assert.equal(mobile.client.presence?.readOnly, true, 'the observer must not acquire control during the gap');
  assert.ok(requests.some((req) => req.kind === 'pull' && req.targetId === turnId && req.sinceSeq === 2));
  assert.equal(requests.filter((req) => req.kind === 'code').length, 1);
  // Duplicate replay is invisible, and a future event cannot skip a missing frame.
  daemon.ws.send(JSON.stringify(saved[2]));
  const fifth = { requestId: turnId, type: 'done', seq: 5, text: 'Finished' };
  saved.push({ requestId: turnId, type: 'delta', seq: 4, text: ' recovered gap' }, fifth);
  daemon.ws.send(JSON.stringify(fifth));
  await waitFor(() => desktop.frames.some((frame) => frame.seq === 5));
  assert.deepEqual(desktop.frames.filter((frame) => Number(frame.seq) >= 3).map((frame) => frame.seq), [3, 4, 5]);
  desktop.client.close();
  assert.equal(daemon.ws.readyState, WebSocket.OPEN, 'closing a view leaves the host connected');
  assert.equal(requests.filter((req) => req.kind === 'cancel').length, 0);
});

test('client rejects an interrupted mutation and never retries it', { timeout: 10000 }, async (t) => {
  const daemon = connect('daemon', 'lost-desktop-response');
  await daemon.open;
  let socket: WebSocket;
  const client = new RoomClient({
    url: `ws://127.0.0.1:${port}/api/room?userId=lost-desktop-response`, deviceId: 'desktop',
    requestId: uuidv7, retryMs: 10,
    socket(url) { return socket = new WebSocket(url); },
  });
  t.after(() => { client.close(); daemon.ws.close(); });
  client.start();
  await waitFor(() => client.presence?.daemonConnected === true);
  const id = uuidv7();
  const outcome = assert.rejects(client.request({ id, kind: 'workspaces', command: { action: 'create', repoId: 'repo', title: 'Draft' } }), /interrupted/);
  await waitFor(() => daemon.inbox.some((frame) => JSON.parse(frame).id === id));
  socket!.terminate();
  await outcome;
  await waitFor(() => client.presence?.daemonConnected === true);
  assert.equal(daemon.inbox.filter((frame) => JSON.parse(frame).id === id).length, 1);
});

test('desktop credentials preserve pairing, stay account scoped and revoke only that desktop', async (t) => {
  const user = 'desktop-pairing-owner', key = `luc_pc_${'a'.repeat(64)}`;
  const daemon = connect('daemon', user);
  await daemon.open;
  const health = { auth: 'unknown', allowance: 'unknown' };
  daemon.ws.send(JSON.stringify({ type: 'computer_hello', id: 'paired-mac', name: 'Paired Mac',
    runtime: { protocol: 1, features: ['code', 'workspaces'], permissions: ['coding'],
      providers: { claude: health, codex: health }, defaults: { chat: 'claude', code: 'claude' } } }));
  await waitFor(() => savedComputers.get(user)?.id === 'paired-mac');
  const mobile = connect('phone', user, { id: 'mobile' }); await mobile.open;
  const desktop = connect('phone', user, { id: 'desktop', observe: true }, key); await desktop.open;
  const other = connect('phone', 'desktop-other-account', { id: 'other' }); await other.open;
  t.after(() => { daemon.ws.close(); mobile.ws.close(); desktop.ws.close(); other.ws.close(); });
  await waitFor(() => desktop.inbox.some((raw) => JSON.parse(raw).computer?.id === 'paired-mac'));
  assert.equal(savedComputers.get(user)?.id, 'paired-mac');
  const id = uuidv7();
  other.ws.send(JSON.stringify({ id, kind: 'code', repoId: 'repo', prompt: 'Must not reach another account' }));
  await waitFor(() => other.inbox.some((raw) => JSON.parse(raw).requestId === id));
  assert.ok(!daemon.inbox.some((raw) => raw.includes(id)));
  disconnectCredential(createHash('sha256').update(key).digest('hex'));
  assert.equal(await desktop.closed, 4401);
  assert.equal(daemon.ws.readyState, WebSocket.OPEN);
  assert.equal(mobile.ws.readyState, WebSocket.OPEN);
  assert.equal(savedComputers.get(user)?.id, 'paired-mac');
});

test('idle daemon heartbeats do not read or write computer presence', async (t) => {
  const userId = 'idle-computer';
  let reads = 0, writes = 0;
  const get = computers.get, observe = computers.observe;
  t.mock.method(computers, 'get', async (id: string) => {
    if (id === userId) reads++;
    return get(id);
  });
  t.mock.method(computers, 'observe', async (uid: string, id: string, name: string) => {
    if (uid === userId) writes++;
    return observe(uid, id, name);
  });
  const daemon = connect('daemon', userId);
  t.after(() => daemon.ws.close());
  await daemon.open;
  await waitFor(() => writes === 1);
  const baseline = writes;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (let minute = 0; minute < 10; minute++) {
    now += 60_001;
    daemon.inbox.length = 0;
    daemon.ws.pong();
    daemon.ws.send('{"t":"ka"}');
    await waitFor(() => daemon.inbox.includes('{"t":"kb"}'));
  }
  assert.equal(writes, baseline);
  assert.equal(reads, 0, 'no presence lookup without a phone to receive it');
  daemon.ws.send('actual-work');
  await waitFor(() => writes === baseline + 1);
});

test('bridges phone <-> daemon over a real socket, opaquely', async () => {
  const daemon = connect('daemon', 'u1');
  const phone = connect('phone', 'u1');
  await Promise.all([daemon.open, phone.open]);

  phone.ws.send('cipher-up');
  await waitFor(
    () => daemon.inbox.includes('cipher-up'),
    3000,
    'daemon receives',
  );

  daemon.ws.send('cipher-down');
  await waitFor(
    () => phone.inbox.includes('cipher-down'),
    3000,
    'phone receives',
  );

  phone.ws.close();
  daemon.ws.close();
});

test('a reconnecting phone re-pairs and bridging resumes', async () => {
  const daemon = connect('daemon', 'u2');
  const phone1 = connect('phone', 'u2');
  await Promise.all([daemon.open, phone1.open]);

  phone1.ws.close();
  await waitFor(
    () => phone1.ws.readyState === WebSocket.CLOSED,
    3000,
    'phone1 closed',
  );

  const phone2 = connect('phone', 'u2');
  await phone2.open;
  phone2.ws.send('after-reconnect');
  await waitFor(
    () => daemon.inbox.includes('after-reconnect'),
    3000,
    'daemon receives post-reconnect',
  );

  phone2.ws.close();
  daemon.ws.close();
});

test('replays a turn buffered while the phone was absent to a (re)joining phone, seq preserved', async () => {
  // Daemon runs a whole turn with NO phone connected — a live-only relay would drop
  // every frame. The room must buffer them and replay on the phone's first join. The
  // daemon authors each frame's `seq`; the relay forwards/replays them verbatim.
  const daemon = connect('daemon', 'u3');
  await daemon.open;

  daemon.ws.send(
    JSON.stringify({ type: 'delta', requestId: 'r1', text: 'Hel', seq: 1 }),
  );
  daemon.ws.send(
    JSON.stringify({ type: 'delta', requestId: 'r1', text: 'lo', seq: 2 }),
  );
  daemon.ws.send(
    JSON.stringify({ type: 'done', requestId: 'r1', text: 'Hello', seq: 3 }),
  );

  const phone = connect('phone', 'u3');
  await phone.open;
  await waitFor(
    () => phone.inbox.some((m) => m.includes('"type":"done"')),
    3000,
    'done replayed',
  );

  const frames = phone.inbox
    .map((m) => JSON.parse(m))
    .filter((f) => f.requestId === 'r1');
  assert.deepEqual(
    frames.map((f) => f.text),
    ['Hel', 'lo', 'Hello'],
  );
  // The terminal answer landed post-join, each frame carrying the daemon's monotonic seq
  // the phone dedups on (a real client that already saw seq 1..N drops the replayed ones).
  assert.deepEqual(
    frames.map((f) => f.seq),
    [1, 2, 3],
  );
  assert.equal(frames[2].type, 'done');

  phone.ws.close();
  daemon.ws.close();
});

test('a second device is told and closed while the first keeps the room (#221)', async () => {
  const daemon = connect('daemon', 'u4');
  const phone = connect('phone', 'u4', { id: 'phone-1' });
  await Promise.all([daemon.open, phone.open]);

  // The simulator dials in behind the phone's back — it must park, not take over.
  const sim = connect('phone', 'u4', { id: 'sim-2' });
  await sim.open;
  assert.equal(await sim.closed, 4410);
  assert.deepEqual(JSON.parse(sim.inbox[0]!), {
    type: 'device_conflict',
    outcome: 'rejected',
  });

  // The phone never noticed: still open, still bridged.
  assert.equal(phone.ws.readyState, WebSocket.OPEN);
  phone.ws.send('still-mine');
  await waitFor(
    () => daemon.inbox.includes('still-mine'),
    3000,
    'phone still bridged',
  );

  // "Use here" on the simulator: now it claims the room and the phone is told why it lost it.
  const simAgain = connect('phone', 'u4', { id: 'sim-2', takeover: true });
  await simAgain.open;
  // (the phone's inbox already holds presence frames from the daemon joining)
  await waitFor(
    () => phone.inbox.some((m) => m.includes('device_conflict')),
    3000,
    'phone told it was evicted',
  );
  assert.deepEqual(JSON.parse(phone.inbox.at(-1)!), {
    type: 'device_conflict',
    outcome: 'evicted',
  });
  assert.equal(await phone.closed, 4409);

  simAgain.ws.send('mine-now');
  await waitFor(
    () => daemon.inbox.includes('mine-now'),
    3000,
    'sim bridged after takeover',
  );

  simAgain.ws.close();
  daemon.ws.close();
});

test('an unauthenticated socket (no userId) is closed', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/room?role=phone`);
  const closeCode = await new Promise<number>((resolve, reject) => {
    ws.on('close', (code) => resolve(code));
    ws.on('error', reject);
    setTimeout(() => reject(new Error('no close')), 3000);
  });
  assert.equal(closeCode, 4401);
});

test('never paired is distinct from asleep and computer identity is account scoped', async () => {
  const phone = connect('phone', 'computer-owner');
  const stranger = connect('phone', 'computer-other');
  await Promise.all([phone.open, stranger.open]);
  await waitFor(() => phone.inbox.some((f) => JSON.parse(f).computer === null));
  const daemon = connect('daemon', 'computer-owner');
  await daemon.open;
  const runtime = {
    protocol: 1,
    features: ['ask'],
    permissions: [],
    defaults: { chat: 'claude', code: 'codex' },
    providers: {
      claude: {
        auth: 'login_required',
        allowance: 'unknown',
        problem: 'login',
      },
      codex: { auth: 'authenticated', allowance: 'unknown' },
    },
  };
  daemon.ws.send(
    JSON.stringify({
      type: 'computer_hello',
      id: 'installed-1',
      name: 'Studio',
      runtime,
    }),
  );
  await waitFor(() =>
    phone.inbox.some((f) => JSON.parse(f).computer?.id === 'installed-1'),
  );
  assert.ok(
    !stranger.inbox.some((f) => JSON.parse(f).computer?.id === 'installed-1'),
  );
  daemon.ws.close();
  await waitFor(() =>
    phone.inbox.some((f) => {
      const p = JSON.parse(f);
      return (
        p.type === 'presence' &&
        p.daemonConnected === false &&
        p.computer?.name === 'Studio'
      );
    }),
  );
  const last = phone.inbox
    .map((f) => JSON.parse(f))
    .filter((f) => f.type === 'presence')
    .at(-1);
  assert.equal(last.runtime, null);
  assert.ok(last.computer.lastSeenAt);
  phone.ws.close();
  const rejoined = connect('phone', 'computer-owner');
  await rejoined.open;
  await waitFor(() =>
    rejoined.inbox.some((f) => JSON.parse(f).computer?.id === 'installed-1'),
  );
  rejoined.ws.close();
  stranger.ws.close();
});

test('phone metadata cannot establish pairing and absent computer never requests replay', async () => {
  const phone = connect('phone', 'no-spoof');
  await phone.open;
  phone.ws.send(
    JSON.stringify({
      type: 'computer_hello',
      id: 'spoof',
      name: 'Fake',
      runtime: {},
    }),
  );
  phone.ws.send(
    JSON.stringify({ id: 'request-absent', kind: 'ask', prompt: 'fixture' }),
  );
  await waitFor(() =>
    phone.inbox.some((f) => JSON.parse(f).requestId === 'request-absent'),
  );
  const error = phone.inbox
    .map((f) => JSON.parse(f))
    .find((f) => f.requestId === 'request-absent');
  assert.equal(error.retryable, false);
  assert.doesNotMatch(error.message, /few seconds/);
  assert.equal(await computers.get('no-spoof'), null);
  phone.ws.close();
});

test('a second client observes an active turn but cannot execute or resolve approvals', async () => {
  const daemon = connect('daemon', 'observers');
  const controller = connect('phone', 'observers', { id: 'controller' });
  await Promise.all([daemon.open, controller.open]);
  const observer = new WebSocket(
    `ws://127.0.0.1:${port}/api/room?role=phone&userId=observers&device=observer&observe=1`,
  );
  const inbox: Record<string, unknown>[] = [];
  observer.on('message', (data) => inbox.push(JSON.parse(data.toString())));
  await new Promise<void>((resolve) => observer.on('open', resolve));
  await waitFor(() =>
    inbox.some((frame) => frame.type === 'presence' && frame.readOnly === true),
  );
  daemon.ws.send(
    JSON.stringify({
      type: 'delta',
      requestId: 'active',
      seq: 1,
      text: 'saved output',
    }),
  );
  daemon.ws.send(
    JSON.stringify({
      type: 'approval_request',
      requestId: 'active',
      id: 'approval',
      toolName: 'Bash',
    }),
  );
  await waitFor(() => inbox.some((frame) => frame.type === 'approval_request'));
  assert.ok(
    controller.inbox.some((frame) => JSON.parse(frame).type === 'delta'),
  );
  observer.send(
    JSON.stringify({
      id: 'forbidden',
      kind: 'permission',
      targetId: 'active',
      approvalId: 'approval',
      decision: 'allow',
    }),
  );
  await waitFor(() => inbox.some((frame) => frame.requestId === 'forbidden'));
  assert.ok(
    !daemon.inbox.some((frame) => JSON.parse(frame).id === 'forbidden'),
  );
  observer.send(
    JSON.stringify({ id: 'read', kind: 'pull', targetId: 'active' }),
  );
  await waitFor(() =>
    daemon.inbox.some((frame) => JSON.parse(frame).id === 'read'),
  );
  observer.send(JSON.stringify({ id: 'read-automations', kind: 'getAutomations' }));
  await waitFor(() => daemon.inbox.some((frame) => JSON.parse(frame).id === 'read-automations'));
  observer.send(JSON.stringify({ id: 'read-commands', kind: 'commands', provider: 'codex' }));
  await waitFor(() => daemon.inbox.some((frame) => JSON.parse(frame).id === 'read-commands'));
  observer.send(JSON.stringify({ id: 'read-mcp', kind: 'mcp-status', provider: 'codex' }));
  await waitFor(() => daemon.inbox.some((frame) => JSON.parse(frame).id === 'read-mcp'));
  for (const action of ['list', 'history', 'settings', 'model-settings', 'overview-source']) {
    const id = `read-workspace-${action}`;
    observer.send(JSON.stringify({ id, kind: 'workspaces', command: { action, repoId: 'fixture' } }));
    await waitFor(() => daemon.inbox.some((frame) => JSON.parse(frame).id === id));
  }
  for (const action of ['create', 'import', 'continue-run', 'archive', 'clear-history', 'overview']) {
    const id = `change-workspace-${action}`;
    observer.send(JSON.stringify({ id, kind: 'workspaces', command: { action, repoId: 'fixture' } }));
    await waitFor(() => inbox.some((frame) => frame.requestId === id));
    assert.ok(!daemon.inbox.some((frame) => JSON.parse(frame).id === id));
  }
  for (const action of ['read', 'terminalRead']) {
    const id = `editor-${action}`;
    observer.send(JSON.stringify({ id, kind: 'workspace-io', command: { repoId: 'fixture', checkout: true, operation: { action, path: 'file.txt' } } }));
    await waitFor(() => daemon.inbox.some((frame) => JSON.parse(frame).id === id));
  }
  for (const action of ['save', 'terminalOpen', 'terminalWrite', 'run', 'commit']) {
    const id = `editor-${action}`;
    observer.send(JSON.stringify({ id, kind: 'workspace-io', command: { repoId: 'fixture', checkout: true, operation: { action } } }));
    await waitFor(() => inbox.some((frame) => frame.requestId === id));
    assert.ok(!daemon.inbox.some((frame) => { try { return JSON.parse(frame).id === id; } catch { return false; } }));
  }
  controller.ws.send('controller-still-owns-workspace');
  await waitFor(() => daemon.inbox.includes('controller-still-owns-workspace'));
  observer.send(JSON.stringify({ id: 'change-automations', kind: 'automation', command: { action: 'run', jobId: 'job' } }));
  await waitFor(() => inbox.some((frame) => frame.requestId === 'change-automations'));
  assert.ok(!daemon.inbox.some((frame) => frame.includes('change-automations')));
  observer.close();
  controller.ws.close();
  daemon.ws.close();
});

test('desktop waits for Use here even when it is the first client', async (t) => {
  const userId = 'desktop-explicit-control';
  const daemon = connect('daemon', userId);
  const desktop = connect('phone', userId, { id: 'desktop', observe: true, explicitControl: true });
  t.after(() => { daemon.ws.terminate(); desktop.ws.terminate(); });
  await Promise.all([daemon.open, desktop.open]);
  await waitFor(() => desktop.inbox.some(raw => JSON.parse(raw).readOnly === true));
  desktop.ws.send(JSON.stringify({ id: 'no-claim', kind: 'code' }));
  await waitFor(() => desktop.inbox.some(raw => JSON.parse(raw).requestId === 'no-claim'));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === 'no-claim'), false);
  desktop.ws.terminate(); await desktop.closed;

  const claimed = connect('phone', userId, { id: 'desktop', observe: true, explicitControl: true, takeover: true });
  t.after(() => claimed.ws.terminate()); await claimed.open;
  await waitFor(() => claimed.inbox.some(raw => JSON.parse(raw).readOnly === false));
  claimed.ws.terminate(); await claimed.closed;
  const reconnected = connect('phone', userId, { id: 'desktop', observe: true, explicitControl: true });
  t.after(() => reconnected.ws.terminate()); await reconnected.open;
  await waitFor(() => reconnected.inbox.some(raw => JSON.parse(raw).readOnly === false));
});

test('a phone reconnects without losing control to an idle desktop', async (t) => {
  const userId = 'controller-reconnect';
  const peers: ReturnType<typeof connect>[] = [];
  const join = (role: 'phone' | 'daemon', device?: { id: string; observe?: boolean; takeover?: boolean }) => {
    const peer = connect(role, userId, device); peers.push(peer); return peer;
  };
  t.after(() => { for (const peer of peers) peer.ws.terminate(); });
  const presence = (peer: ReturnType<typeof connect>) => peer.inbox.map(raw => JSON.parse(raw))
    .filter(frame => frame.type === 'presence').at(-1);
  const daemon = join('daemon');
  const phone = join('phone', { id: 'phone', observe: true });
  await Promise.all([daemon.open, phone.open]);
  await waitFor(() => presence(phone)?.readOnly === false);
  const desktop = join('phone', { id: 'desktop', observe: true });
  await desktop.open;
  await waitFor(() => presence(desktop)?.readOnly === true);

  const beforeClose = desktop.inbox.length;
  phone.ws.terminate(); await phone.closed;
  await waitFor(() => desktop.inbox.slice(beforeClose).some(raw => JSON.parse(raw).type === 'presence'));
  assert.equal(presence(desktop).readOnly, true);
  desktop.ws.send(JSON.stringify({ id: 'background-write', kind: 'code' }));
  await waitFor(() => desktop.inbox.some(raw => JSON.parse(raw).requestId === 'background-write'));
  assert.equal(daemon.inbox.some(raw => JSON.parse(raw).id === 'background-write'), false);

  desktop.ws.terminate(); await desktop.closed;
  const desktopAgain = join('phone', { id: 'desktop', observe: true });
  await desktopAgain.open;
  await waitFor(() => presence(desktopAgain)?.readOnly === true);
  const phoneAgain = join('phone', { id: 'phone', observe: true });
  await phoneAgain.open;
  await waitFor(() => presence(phoneAgain)?.readOnly === false);
  phoneAgain.ws.send(JSON.stringify({ id: 'after-reconnect', kind: 'code' }));
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === 'after-reconnect'));

  phoneAgain.ws.terminate(); await phoneAgain.closed;
  const claimed = join('phone', { id: 'desktop', observe: true, takeover: true });
  await claimed.open;
  await waitFor(() => presence(claimed)?.readOnly === false);
  claimed.ws.send(JSON.stringify({ id: 'explicit-claim', kind: 'code' }));
  await waitFor(() => daemon.inbox.some(raw => JSON.parse(raw).id === 'explicit-claim'));
});

test('offline pull errors correlate with the original turn and defer only output recovery', async () => {
  const phone = connect('phone', 'offline-recovery');
  await phone.open;
  phone.ws.send(
    JSON.stringify({ id: 'pull-id', kind: 'pull', targetId: 'original-id' }),
  );
  await waitFor(() =>
    phone.inbox.some((frame) => JSON.parse(frame).requestId === 'original-id'),
  );
  const error = phone.inbox
    .map((frame) => JSON.parse(frame))
    .find((frame) => frame.requestId === 'original-id');
  assert.equal(error.retryable, true);
  phone.ws.close();
});


function registration(id: string, features = ['ask']) {
  const health = { auth: 'authenticated', allowance: 'unknown' };
  return { type: 'computer_hello', id, name: 'Fresh installation', runtime: {
    protocol: 1, appVersion: '0.10.0', features, permissions: [],
    providers: { claude: health, codex: health }, defaults: { chat: 'claude', code: 'codex' },
  } };
}

test('registration must commit before the relay routes a probe or an automatic command', async t => {
  const user = randomUUID();
  const daemon = connect('daemon', user, { id: 'fresh', routed: true });
  const phone = connect('phone', user, { id: 'mobile', automaticControl: true });
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  t.after(() => { finish(); daemon.ws.terminate(); phone.ws.terminate(); });
  const observe = computers.observe;
  t.mock.method(computers, 'observe', async (uid: string, id: string, name: string) => {
    if (uid === user) await hold;
    return observe(uid, id, name);
  });
  await Promise.all([daemon.open, phone.open]);
  const probe = { type: 'daemon_update_probe', protocol: 1, version: '0.10.0', nonce: randomUUID() };
  daemon.ws.send(JSON.stringify(registration('fresh')));
  daemon.ws.send(JSON.stringify({ ...probe, version: '0.9.0' }));
  daemon.ws.send(JSON.stringify(probe));
  daemon.ws.send('{"t":"ka"}');
  await waitFor(() => daemon.inbox.includes('{"t":"kb"}'));
  for (const computerId of [undefined, 'fresh']) {
    const request = { id: uuidv7(), kind: 'workspaces', command: { action: 'list' } };
    phone.ws.send(JSON.stringify({ type: 'client_command', computerId, request }));
    await waitFor(() => phone.inbox.some(raw => JSON.parse(raw).requestId === request.id));
  }
  assert.deepEqual(daemon.inbox, ['{"t":"kb"}']);
  finish();
  await waitFor(() => daemon.inbox.length > 1);
  assert.deepEqual(daemon.inbox.slice(1).map(raw => JSON.parse(raw)), [
    { ...probe, type: 'daemon_update_ready', computerId: 'fresh' },
  ]);
  assert.equal(savedComputers.get(user)?.id, 'fresh');
});

test('failed or incompatible registrations cannot announce readiness', async t => {
  const observe = computers.observe;
  for (const [id, code] of [['write', 1011], ['invalid', 4400], ['other', 4401], ['revoked', 4401], ['limit', 1011]] as const) {
    const user = randomUUID();
    const daemon = connect('daemon', user, { id: 'fresh', routed: true });
    t.after(() => daemon.ws.terminate());
    t.mock.method(computers, 'observe', async (uid: string, key: string, name: string) => {
      if (uid === user && id === 'revoked') throw createError('DEVICE_REVOKED', 'secret', 401);
      if (uid === user && id === 'limit') throw createError('DEVICE_LIMIT', 'secret', 409);
      if (uid === user) throw new Error('database unavailable');
      return observe(uid, key, name);
    });
    let reason = '';
    daemon.ws.once('close', (_, raw) => { reason = raw.toString(); });
    await daemon.open;
    daemon.ws.send(JSON.stringify(registration(id === 'other' ? id : 'fresh', id === 'invalid' ? ['x'.repeat(81)] : ['ask'])));
    daemon.ws.send(JSON.stringify({ type: 'daemon_update_probe', protocol: 1, version: '0.10.0', nonce: randomUUID() }));
    assert.equal(await daemon.closed, code);
    assert.doesNotMatch(reason, /secret|database/);
    if (id === 'revoked') assert.match(reason, /Sign in/);
    if (id === 'limit') assert.match(reason, /Remove an unused device/);
    assert.deepEqual(daemon.inbox, []);
  }
});

test('only an authenticated joined daemon receives update readiness, and phones cannot forge it', async () => {
  const daemon = connect('daemon', 'update-readiness'), phone = connect('phone', 'update-readiness');
  const probe = { type: 'daemon_update_probe', protocol: 1, version: '0.10.0', nonce: randomUUID() };
  try {
    await Promise.all([daemon.open, phone.open]);
    phone.ws.send(JSON.stringify({ ...probe, type: 'daemon_update_ready' }));
    phone.ws.send(Buffer.from(JSON.stringify({ ...probe, type: 'daemon_update_ready' })));
    phone.ws.send(Buffer.from(JSON.stringify(probe)));
    phone.ws.send(JSON.stringify(probe));
    phone.ws.send('after-forgery');
    await waitFor(() => daemon.inbox.includes('after-forgery'));
    assert.equal(daemon.inbox.some((frame) => frame.includes(probe.nonce)), false);
    assert.equal(phone.inbox.some((frame) => frame.includes(probe.nonce)), false);
    daemon.ws.send(JSON.stringify(probe));
    daemon.ws.send('{"t":"ka"}');
    await waitFor(() => daemon.inbox.includes('{"t":"kb"}'));
    assert.equal(daemon.inbox.some(frame => frame.includes(probe.nonce)), false);
    daemon.ws.send(JSON.stringify(registration('legacy')));
    daemon.ws.send(JSON.stringify(probe));
    await waitFor(() => daemon.inbox.some((frame) => frame.includes(probe.nonce)));
    assert.deepEqual(JSON.parse(daemon.inbox.find((frame) => frame.includes(probe.nonce))!), { ...probe, type: 'daemon_update_ready' });
    assert.equal(phone.inbox.some((frame) => frame.includes(probe.nonce)), false);
  } finally { daemon.ws.close(); phone.ws.close(); }
  const rejected = connect('daemon', '');
  rejected.ws.on('open', () => rejected.ws.send(JSON.stringify(probe)));
  await rejected.open;
  assert.equal(await rejected.closed, 4401);
  assert.equal(rejected.inbox.some((frame) => frame.includes(probe.nonce)), false);
});

test('coding activity accepts only the current daemon identity and marks disconnects', async t => {
  const { codingActivityRelay } = await import('../liveActivities/service.js');
  const uid = 'activity-owner';
  const daemon = connect('daemon', uid, { id: 'mac' });
  const phone = connect('phone', uid);
  t.after(() => { daemon.ws.close(); phone.ws.close(); codingActivityRelay.forget(uid); });
  await Promise.all([daemon.open, phone.open]);
  const snapshot = { type: 'coding_activity', protocol: 1, computerId: 'mac', revision: 1, sessions: [] };
  phone.ws.send(JSON.stringify(snapshot)); phone.ws.send('barrier');
  await waitFor(() => daemon.inbox.includes('barrier'));
  assert.equal(codingActivityRelay.current(uid), null);
  daemon.ws.send(JSON.stringify({ ...snapshot, computerId: 'another-mac' }));
  daemon.ws.send('barrier'); await waitFor(() => phone.inbox.includes('barrier'));
  assert.equal(codingActivityRelay.current(uid), null);
  daemon.ws.send(JSON.stringify(snapshot));
  await waitFor(() => codingActivityRelay.current(uid)?.state.connected === true);
  assert.equal(phone.inbox.some(s => s.includes('coding_activity')), false);
  daemon.ws.close(); await daemon.closed;
  await waitFor(() => codingActivityRelay.current(uid)?.state.connected === false);
});

test('progress alerts use only the active authenticated daemon and its account identity', async (t) => {
  const user = randomUUID();
  const computer = randomUUID();
  const daemon = connect('daemon', user);
  const phone = connect('phone', user);
  t.after(() => { daemon.ws.close(); phone.ws.close(); });
  await Promise.all([daemon.open, phone.open]);
  daemon.ws.send(JSON.stringify({ type: 'computer_hello', id: computer, name: 'Mac', runtime: {
    protocol: 1, features: ['ask'], permissions: [], defaults: { chat: 'claude', code: 'codex' },
    providers: { claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } },
  } }));
  await waitFor(() => savedComputers.get(user)?.id === computer);
  const frame = { type: 'coding_progress', requestId: '00000000-0000-7000-8000-000000000001',
    accountId: 'forged-account', computerId: 'forged-computer', repoId: 'repo', notify: true,
    progress: { state: 'uncertain', detail: 'Unknown', checkedAt: Date.now(), lastActivityAt: 0 } };
  const wire = JSON.stringify(frame);
  phone.ws.send(wire);
  await waitFor(() => daemon.inbox.includes(wire));
  assert.equal(progressAlerts.filter(a => a.account === user).length, 0);
  daemon.ws.send(wire);
  await waitFor(() => phone.inbox.includes(wire));
  assert.deepEqual(progressAlerts.filter(a => a.account === user), [{ account: user, computer, frame }]);
});
