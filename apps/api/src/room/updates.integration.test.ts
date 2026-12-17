import test, { before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { serve, type ServerType } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { WebSocket } from 'ws';
import { createUpdateHandler, closeUpdateConnections, closeUpdateAccountConnections } from './updates.js';
import { createRoomHandler } from './index.js';
import { disconnectCredential } from './credentialSockets.js';
import { reserveComputerSetup } from './computerSetupGate.js';

let server: ServerType, port: number;
before(async () => {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  const auth = async (c: any) => {
    const id = c.req.query('account');
    if (id === 'revoke-during-auth') disconnectCredential(createHash('sha256').update('luc_pc_race').digest('hex'));
    if (id === 'delete-during-auth') closeUpdateAccountConnections(id);
    if (id === 'other-account-switch') {
      reserveComputerSetup('separate-account')?.(true);
      disconnectCredential(createHash('sha256').update('luc_pc_separate_account').digest('hex'));
    }
    return id && c.req.header('Authorization') ? { id } : null;
  };
  const computers = { get: async (account: string) => {
    if (account === 'switch-during-host-check') reserveComputerSetup(account)?.(true);
    return { id: 'computer', name: 'Mac', pairedAt: '', lastSeenAt: '' };
  },
    observe: async () => ({ id: 'computer', name: 'Mac', pairedAt: '', lastSeenAt: '' }) };
  app.get('/api/computer-updates', createUpdateHandler(upgradeWebSocket, auth, computers));
  app.get('/api/room', createRoomHandler(upgradeWebSocket, auth, computers));
  port = await new Promise<number>((resolve) => {
    server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info) => resolve(info.port));
    injectWebSocket(server);
  });
});
after(() => { closeUpdateConnections(true); server.close(); });
function connect(t: TestContext, role: string, account: string = randomUUID(), device = role === 'supervisor' ? 'computer' : 'iphone',
  key = role === 'supervisor' ? 'luc_pc_test' : 'phone-jwt', path = '/api/computer-updates', release?: string, takeover = false, doctor = false) {
  const url = new URL(path, `http://127.0.0.1:${port}`);
  url.protocol = 'ws:'; url.search = new URLSearchParams({ role, account, device, protocol: '1' }).toString();
  if (doctor) url.searchParams.set('doctor', '1');
  if (release) url.searchParams.set('release', release);
  if (takeover) url.searchParams.set('takeover', '1');
  const socket = new WebSocket(url, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
  const inbox: any[] = [];
  socket.on('message', (data) => { inbox.push(JSON.parse(data.toString())); });
  const open = once(socket, 'open'), closed = once(socket, 'close');
  t.after(() => socket.terminate());
  return { socket, inbox, open, closed };
}
async function until(check: () => boolean) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 5)); }
  assert.fail('Expected update frame');
}
const hello = { type: 'update_client', protocol: 1, releaseId: 'ios-v1' };
const status = { type: 'update_status', protocol: 1,
  status: { protocol: 1, installedVersion: '0.9.5', targetVersion: '0.10.0', phase: 'restarting', required: true },
  devices: [{ deviceId: 'iphone', releaseId: 'ios-v1', state: 'update_computer', protocol: null },
    { deviceId: 'ipad', releaseId: 'ios-v1', state: 'ready', protocol: 1 }],
};

test('status survives the AI daemon disconnect and reports reach only the same account', async (t) => {
  const account = randomUUID();
  const phone = connect(t, 'phone', account), ipad = connect(t, 'phone', account, 'ipad');
  const other = connect(t, 'phone');
  await Promise.all([phone.open, ipad.open, other.open]);
  phone.socket.send(JSON.stringify(hello)); ipad.socket.send(JSON.stringify(hello));
  const supervisor = connect(t, 'supervisor', account);
  await supervisor.open;
  await until(() => supervisor.inbox.filter((frame) => frame.type === 'update_client').length === 2);
  assert.deepEqual(supervisor.inbox[0], { type: 'update_connected', protocol: 1 });
  const daemon = connect(t, 'daemon', account, 'computer', 'luc_pc_ai', '/api/room');
  await daemon.open; daemon.socket.close(); await daemon.closed;
  supervisor.socket.send(JSON.stringify(status));
  await until(() => phone.inbox.at(-1)?.status?.phase === 'restarting' && ipad.inbox.at(-1)?.device?.state === 'ready');
  assert.equal(phone.inbox.at(-1).connected, true);
  assert.equal(phone.inbox.at(-1).device.deviceId, 'iphone');
  assert.equal('devices' in phone.inbox.at(-1), false);
  assert.equal(other.inbox.some((frame) => frame.status !== null), false);
});

test('supervisor reconnect clears stale status and replays connected devices without stale-close eviction', async (t) => {
  const account = randomUUID(), phone = connect(t, 'phone', account);
  const old = connect(t, 'supervisor', account);
  await Promise.all([phone.open, old.open]); phone.socket.send(JSON.stringify(hello));
  old.socket.send(JSON.stringify(status));
  await until(() => phone.inbox.at(-1)?.status?.phase === 'restarting');
  const next = connect(t, 'supervisor', account);
  await next.open; assert.equal((await old.closed)[0], 4409);
  await until(() => next.inbox.some((frame) => frame.type === 'update_client'));
  assert.equal(phone.inbox.at(-1).status, null);
  next.socket.send(JSON.stringify({ ...status, status: { ...status.status, phase: 'verifying' } }));
  await until(() => phone.inbox.at(-1)?.status?.phase === 'verifying');
  next.socket.close(); await next.closed;
  await until(() => phone.inbox.at(-1)?.connected === false);
  assert.equal(phone.inbox.at(-1).status, null);
});

test('rejects missing auth, wrong roles, unpaired computers and raced credential/account revocation', async (t) => {
  for (const args of [
    ['phone', randomUUID(), 'iphone', ''], ['supervisor', randomUUID(), 'computer', 'phone-jwt'],
    ['phone', randomUUID(), 'iphone', 'luc_other_key'], ['supervisor', randomUUID(), 'wrong', 'luc_pc_test'],
    ['supervisor', 'revoke-during-auth', 'computer', 'luc_pc_race'], ['phone', 'delete-during-auth', 'iphone', 'phone-jwt'],
  ]) {
    const peer = connect(t, args[0]!, args[1]!, args[2]!, args[3]!);
    await peer.open; assert.equal((await peer.closed)[0], 4401);
    assert.equal(peer.inbox.length, 0);
  }
});

test('another account’s switch and credential revocation leave connecting hosts alone', async t => {
  const account = 'other-account-switch';
  const daemon = connect(t, 'daemon', account, 'computer', 'luc_pc_unchanged', '/api/room');
  const reader = connect(t, 'phone', account, 'desktop', 'phone-jwt', '/api/room');
  const supervisor = connect(t, 'supervisor', account, 'computer', 'luc_pc_unchanged');
  await until(() => reader.inbox.some(frame => frame.type === 'presence' && frame.daemonConnected) &&
    supervisor.inbox.some(frame => frame.type === 'update_connected'));
  assert.equal(daemon.socket.readyState, WebSocket.OPEN);
  const stale = connect(t, 'supervisor', 'switch-during-host-check');
  assert.equal((await stale.closed)[0], 4401);
});

test('phones cannot forge status, select a download or spoof another device, even in binary frames', async (t) => {
  for (const frame of [status, { ...hello, deviceId: 'ipad' }, { ...hello, url: 'https://evil.example/runtime' }]) {
    const phone = connect(t, 'phone'); await phone.open;
    phone.socket.send(Buffer.from(JSON.stringify(frame)));
    assert.equal((await phone.closed)[0], 4400);
  }
  const phone = connect(t, 'phone'); await phone.open;
  phone.socket.send('x'.repeat(128 * 1024 + 1));
  assert.equal((await phone.closed)[0], 4400);
});

test('revoking a computer credential closes the updater; account deletion also closes phones', async (t) => {
  const account = randomUUID(), key = 'luc_pc_revoked_update';
  const supervisor = connect(t, 'supervisor', account, 'computer', key), phone = connect(t, 'phone', account);
  await Promise.all([supervisor.open, phone.open]);
  disconnectCredential(createHash('sha256').update(key).digest('hex'));
  assert.equal((await supervisor.closed)[0], 4401);
  await until(() => phone.inbox.at(-1)?.connected === false);
  closeUpdateAccountConnections(account);
  assert.equal((await phone.closed)[0], 4401);
});

test('managed AI work uses exact per-device compatibility while controls and output recovery remain available', async (t) => {
  const account = randomUUID();
  const supervisor = connect(t, 'supervisor', account), observer = connect(t, 'phone', account);
  const daemon = connect(t, 'daemon', account, 'computer', 'luc_pc_ai', '/api/room');
  const ipad = connect(t, 'phone', account, 'ipad', 'phone-jwt', '/api/room', 'ios-v1');
  await Promise.all([supervisor.open, observer.open, daemon.open, ipad.open]);
  daemon.socket.send(JSON.stringify({ type: 'computer_hello', id: 'computer', name: 'Mac', runtime: {
    protocol: 1, managedUpdates: 1, features: ['ask'], permissions: [], defaults: { chat: 'claude', code: 'claude' },
    providers: { claude: { auth: 'unknown', allowance: 'unknown' }, codex: { auth: 'unknown', allowance: 'unknown' } },
  } }));
  await until(() => ipad.inbox.some((frame) => frame.runtime?.managedUpdates === 1));
  const publish = async (phase: string, devices = status.devices) => {
    const count = observer.inbox.length;
    supervisor.socket.send(JSON.stringify({ ...status, status: { ...status.status, phase }, devices }));
    await until(() => observer.inbox.length > count);
  };
  await publish('current');
  const id = randomUUID(); ipad.socket.send(JSON.stringify({ id, kind: 'ask', prompt: 'compatible iPad' }));
  await until(() => daemon.inbox.some((frame) => frame.id === id));
  ipad.socket.close(); await ipad.closed;
  const phone = connect(t, 'phone', account, 'iphone', 'phone-jwt', '/api/room', 'ios-v1', true);
  await phone.open;
  const blocked = randomUUID(); phone.socket.send(Buffer.from(JSON.stringify({ id: blocked, kind: 'ask', prompt: 'new phone' })));
  await until(() => phone.inbox.some((frame) => frame.requestId === blocked && frame.code === 'computer_update_required'));
  assert.equal(daemon.inbox.some((frame) => frame.id === blocked), false);
  for (const kind of ['cancel', 'permission', 'steer', 'queue-control', 'pull']) {
    const control = randomUUID(); phone.socket.send(JSON.stringify({ id: control, kind, targetId: id }));
    await until(() => daemon.inbox.some((frame) => frame.id === control));
  }
  await publish('current', [{ deviceId: 'iphone', releaseId: 'ios-v1', state: 'ready', protocol: 2 }]);
  const wrongProtocol = randomUUID(); phone.socket.send(JSON.stringify({ id: wrongProtocol, kind: 'ask' }));
  await until(() => phone.inbox.some((frame) => frame.requestId === wrongProtocol && /Update Lucidity/.test(frame.message)));
  await publish('waiting_for_work', [{ deviceId: 'iphone', releaseId: 'ios-v1', state: 'ready', protocol: 1 }]);
  for (const action of ['terminalRead', 'terminalWrite', 'terminalResize', 'stopRun', 'shellList', 'shellStop']) {
    const control = randomUUID(); phone.socket.send(JSON.stringify({ id: control, kind: 'workspace-io', command: { operation: { action } } }));
    await until(() => daemon.inbox.some((frame) => frame.id === control));
  }
  for (const action of ['terminalOpen', 'terminalRestart', 'run', 'save', 'shellStart']) {
    const blocked = randomUUID(); phone.socket.send(JSON.stringify({ id: blocked, kind: 'workspace-io', command: { operation: { action } } }));
    await until(() => phone.inbox.some((frame) => frame.requestId === blocked && frame.code === 'computer_update_required'));
    assert.equal(daemon.inbox.some((frame) => frame.id === blocked), false);
  }
  const cancelAutomation = randomUUID();
  phone.socket.send(JSON.stringify({ id: cancelAutomation, kind: 'automation', command: { action: 'cancel', runId: randomUUID() } }));
  await until(() => daemon.inbox.some((frame) => frame.id === cancelAutomation));
  const startAutomation = randomUUID();
  phone.socket.send(JSON.stringify({ id: startAutomation, kind: 'automation', command: { action: 'run', jobId: randomUUID() } }));
  await until(() => phone.inbox.some((frame) => frame.requestId === startAutomation && frame.code === 'computer_update_required'));
  assert.equal(daemon.inbox.some((frame) => frame.id === startAutomation), false);
  const waiting = randomUUID(); phone.socket.send(JSON.stringify({ id: waiting, kind: 'ask' }));
  await until(() => phone.inbox.some((frame) => frame.requestId === waiting && frame.code === 'computer_update_required'));
  await publish('current', [{ deviceId: 'iphone', releaseId: 'ios-v1', state: 'ready', protocol: 1 }]);
  const allowed = randomUUID(); phone.socket.send(JSON.stringify({ id: allowed, kind: 'ask' }));
  await until(() => daemon.inbox.some((frame) => frame.id === allowed));
  supervisor.socket.close(); await supervisor.closed;
  await until(() => observer.inbox.at(-1)?.connected === false);
  const offline = randomUUID(); phone.socket.send(JSON.stringify({ id: offline, kind: 'ask' }));
  await until(() => phone.inbox.some((frame) => frame.requestId === offline && frame.code === 'computer_update_required'));
  assert.equal(daemon.inbox.some((frame) => frame.id === offline), false);
});


test('a desktop credential observes compatibility but cannot publish supervisor status', async (t) => {
  const account = randomUUID(), key = 'luc_pc_desktop';
  const desktop = connect(t, 'phone', account, 'desktop', key);
  const supervisor = connect(t, 'supervisor', account);
  await Promise.all([desktop.open, supervisor.open]);
  desktop.socket.send(JSON.stringify({ ...hello, releaseId: 'macos-build-1' }));
  await until(() => supervisor.inbox.some((frame) => frame.deviceId === 'desktop' && frame.releaseId === 'macos-build-1'));
  supervisor.socket.send(JSON.stringify({ ...status, devices: [{ deviceId: 'desktop', releaseId: 'macos-build-1', state: 'ready', protocol: 1 }] }));
  await until(() => desktop.inbox.at(-1)?.device?.state === 'ready');
  desktop.socket.send(JSON.stringify(status));
  assert.equal((await desktop.closed)[0], 4400);
  const again = connect(t, 'phone', account, 'desktop', key); await again.open;
  disconnectCredential(createHash('sha256').update(key).digest('hex'));
  assert.equal((await again.closed)[0], 4401);
});

test('Doctor relay binds repair to authenticated account/build/computer and scopes progress', async t => {
  const account = randomUUID(), supervisor = connect(t, 'supervisor', account, 'computer', 'luc_pc_test', '/api/computer-updates', undefined, false, true);
  const phone = connect(t, 'phone', account, 'iphone', 'phone-jwt', '/api/computer-updates', undefined, false, true),
    other = connect(t, 'phone', account, 'ipad', 'phone-jwt', '/api/computer-updates', undefined, false, true);
  const legacy = connect(t, 'phone', account, 'legacy');
  await Promise.all([supervisor.open, phone.open, other.open, legacy.open]);
  phone.socket.send(JSON.stringify(hello)); other.socket.send(JSON.stringify(hello));
  const request = { type: 'doctor_ensure', protocol: 1, id: '01900000-0000-7000-8000-000000000001', computerId: 'computer', capability: 'shell-commands' };
  phone.socket.send(JSON.stringify(request));
  await until(() => supervisor.inbox.some(frame => frame.type === 'doctor_ensure'));
  const received = supervisor.inbox.find(frame => frame.type === 'doctor_ensure');
  assert.deepEqual(received, { ...request, accountId: account, deviceId: 'iphone', releaseId: 'ios-v1' });
  supervisor.socket.send(JSON.stringify({ ...status, doctor: [{ ...received, phase: 'waiting_for_work' }] }));
  await until(() => phone.inbox.at(-1)?.doctor?.length === 1);
  assert.deepEqual(other.inbox.at(-1).doctor, []);
  assert.equal(phone.inbox.at(-1).doctorAvailable, true);
  assert.equal('doctor' in legacy.inbox.at(-1), false);
  assert.equal('doctorAvailable' in legacy.inbox.at(-1), false);
  phone.socket.send(JSON.stringify({ ...request, accountId: 'forged', url: 'https://evil.example' }));
  assert.equal((await phone.closed)[0], 4400);
  other.socket.send(JSON.stringify({ ...request, computerId: 'wrong' }));
  assert.equal((await other.closed)[0], 4400);
});
