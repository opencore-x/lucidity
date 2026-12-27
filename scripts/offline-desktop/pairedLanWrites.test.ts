import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign, X509Certificate, type KeyObject } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { request as https } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createPairedLanEnrollmentControl } from '../../apps/api/src/routes/pairedLanEnrollmentControl.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { pairedLanIssuer } from '../../apps/daemon/src/pairedLan/certificates.js';
import { pairedLanEnrollment } from '../../apps/daemon/src/pairedLan/enrollment.js';
import { lanIdentityBinding, openLanIdentity } from '../../apps/daemon/src/pairedLan/identity.js';
import { PairedLanLeaseStore } from '../../apps/daemon/src/pairedLan/leaseStore.js';
import { LaneQueue } from '../../apps/daemon/src/queue.js';
import { createDirectWriteDoor } from '../../apps/daemon/src/room/directWriteDoor.js';
import { RelayCodeController } from '../../apps/daemon/src/room/relayCodeController.js';
import { DurableTurnQueue } from '../../apps/daemon/src/room/turnQueue.js';
import { TurnLogStore } from '../../apps/daemon/src/turnLog.js';
import { WorkAdmission } from '../../apps/daemon/src/updates/admission.js';
import { LanEnrollment, lanProofMessage, PAIRED_LAN_LEASE_MS } from '../../packages/shared/dist/pairedLanEnrollment.js';
import { PAIRED_LAN_WRITE_BYTES, PAIRED_LAN_WRITE_PATH } from '../../packages/shared/dist/pairedLanWrites.js';
import {
  deliverFrozenCode, freezeCodeSend, HostWriteReplySchema, RELAY_CODE_CONTROLLER_TYPE,
  type CodeSendReply, type CodeSendRoute, type FrozenCodeSend, type HostWriteWorktree,
} from '../../packages/shared/src/index.js';

const macOnly = { skip: process.platform !== 'darwin' && 'macOS protected path checks required', timeout: 30_000 };
const apiUrl = 'https://api.lucidity.build';
const accountId = 'fixture-account', computerId = 'fixture-computer', version = '1.0.0', repoId = 'fixture/repo';
const hostRecord = randomUUID(), generation = 'a'.repeat(64);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const device = (name: string) => ({ name, record: randomUUID(), group: randomUUID(),
  credential: { credential: 'synthetic-' + name, installationProof: hash(name) } });
type Device = ReturnType<typeof device>;
type Lease = { enrollment: LanEnrollment; key: KeyObject };

/** The hosted enrollment control, the agent's enrollment, listener, door, gate, queue and SQLite,
 * with synthetic identities, a fake relay frame and a fake provider. Everything is on loopback. */
async function computer(t: TestContext, switches: { api?: boolean; agent?: boolean } = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'lan-writes-'));
  const teardown: (() => unknown)[] = [() => rm(root, { recursive: true, force: true })];
  t.after(async () => { for (const step of teardown.reverse()) await step(); });
  const repo = join(root, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  const targets: HostWriteWorktree[] = [1, 2].map(index => {
    const workerId = `01900000-0000-7000-8000-00000000000${index}`, path = join(root, `worker-${index}`);
    mkdirSync(path);
    logs.runtime.set('workers', workerId, { workerId, repoId, path, title: `Fixture ${index}`, state: 'ready',
      workspaceId: workerId, conversationId: workerId, createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString() });
    return { repoId, workerId };
  });
  const workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: repoId, path: repo }]);
  const admission = new WorkAdmission(), lanes = new LaneQueue();
  admission.resume();
  /** Every entry to the fake provider. */
  const starts: string[] = [];
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, admission, lanes, sendRaw: () => {},
    async execute(request) {
      starts.push(request.id);
      logs.append(request.id, { type: 'done', requestId: request.id, text: 'Fixture reply', sessionId: 'fixture' });
    } });
  teardown.push(async () => { queue.stop(); await lanes.drain(); logs.close(); });

  let offset = 0;
  const now = () => Date.now() + offset;
  const door = createDirectWriteDoor({ accepting: () => admission.accepting, now });
  const controller = new RelayCodeController(computerId, 1, version,
    { now, workspaces, logs, queue, admission, retainHolder: true, authority: door.authority });
  door.attach({ get fence() { return controller.gate.fence; }, holder: () => controller.holder(),
    route: (kind, sessionId) => controller.gate.route(kind, sessionId) });
  const nonce = randomUUID();
  let sequence = 0;
  controller.opened();
  controller.connected(nonce);
  /** The relay names this device as the one holding Code control, in a new tenure. */
  const takeControl = (holder: Device) => controller.accept({ type: RELAY_CODE_CONTROLLER_TYPE, nonce,
    sequence: ++sequence, accountId, computerId, protocol: 1,
    controller: { deviceId: holder.group, generation: randomUUID(), expiresAt: now() + 30_000 } });

  const phone = device('phone'), desktop = device('desktop');
  const removed = new Set<string>();
  const app = createPairedLanEnrollmentControl({
    enabled: () => true, writes: () => switches.api ?? true, now,
    async authenticate(c, role) {
      const auth = c.req.header('Authorization');
      if (role === 'host') return auth === 'Bearer synthetic-host'
        ? { accountId, deviceRecord: hostRecord, generation, computerId } : undefined;
      const found = [phone, desktop].find(item => auth === 'Bearer ' + item.credential.credential);
      return found && { accountId, deviceRecord: found.record };
    },
    async pairing(_account, record) {
      const found = [phone, desktop].find(item => item.record === record && !removed.has(record));
      return found && { host: hostRecord, generation, computerId, deviceId: found.name, controllerDeviceId: found.group,
        clientRelease: 'client-release' };
    },
    compatibility: () => ({ protocol: 1, daemonRelease: version }),
  });
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    return app.request(url.pathname.replace('/api/paired-lan-enrollment', '') + url.search || '/', init);
  };
  const identity = await openLanIdentity(root, lanIdentityBinding(['writes-fixture']));
  const runtime = { accountId, computerId, protocol: 1, daemonRelease: version, generation,
    endpoint: { hostname: identity.hostname, port: identity.port }, serverCertificate: identity.serverCertificate,
    revision: 'initial' };
  const stopping = new AbortController();
  let listener: { port: number; close(): Promise<void> } | undefined;
  let service: ReturnType<typeof pairedLanEnrollment>;
  /** A new agent process: the saved journal, and nothing that was only in memory. */
  async function startAgent() {
    service = pairedLanEnrollment({ enabled: true, apiUrl, signal: stopping.signal, fetch: fetcher, now,
      store: await PairedLanLeaseStore.open(identity.directory), issue: pairedLanIssuer(identity.issuer),
      identity: () => ({ credential: 'synthetic-host', installationProof: 'f'.repeat(64) }), current: () => runtime,
      authorize: () => now() + PAIRED_LAN_LEASE_MS, ...((switches.agent ?? true) ? { writes: door } : {}) });
    // A restart keeps the port the saved leases name.
    const started = await service.startReads({ enabled: true, address: '127.0.0.1', port: listener?.port ?? 0, identity: identity.tls,
      sources: { config: () => { throw Error('unused'); }, history: async () => { throw Error('unused'); } } });
    assert.ok(started);
    listener = started;
    runtime.endpoint.port = started.port;
  }
  await startAgent();
  teardown.push(() => listener!.close());

  const control = (who: Device, path: string, method: string, body?: unknown) => app.request(path || '/', { method,
    headers: { Authorization: 'Bearer ' + who.credential.credential, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  async function enroll(who: Device, write: HostWriteWorktree[] | null = targets.slice(0, 1)): Promise<Lease> {
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    // The agent's earlier poll is how the control plane knows it can read a write offer.
    await service.refresh();
    const created = await control(who, '', 'POST', { computerId, release: 'client-release', read: { settings: true },
      publicKey: key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      ...(write ? { write: { worktrees: write } } : {}) });
    assert.equal(created.status, 201);
    const challenge = await created.json();
    const path = '/requests/' + challenge.id;
    const signature = sign('sha256', Buffer.from(lanProofMessage(challenge)), key.privateKey).toString('base64');
    assert.equal((await control(who, path + '/proof', 'PUT', { signature })).status, 204);
    await service.refresh();
    const result = await control(who, path, 'GET');
    assert.equal(result.status, 200);
    return { enrollment: LanEnrollment.parse(await result.json()), key: key.privateKey };
  }

  const pem = (der: string) => new X509Certificate(Buffer.from(der, 'base64')).toString();
  const post = (lease: Lease, path: string, body: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    const call = https({ host: '127.0.0.1', port: listener!.port, servername: identity.hostname, method: 'POST', path,
      ca: pem(lease.enrollment.anchor), cert: pem(lease.enrollment.client),
      key: lease.key.export({ format: 'pem', type: 'pkcs8' }) as string, agent: false,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(chunk));
      response.once('end', () => resolve({ status: response.statusCode!, body: Buffer.concat(chunks).toString('utf8') }));
    });
    call.once('error', reject);
    call.end(body);
  });
  const binding = (lease: Lease) => ({ scope: lease.enrollment.pair.peer, leaseId: lease.enrollment.lease.id,
    expiresAt: lease.enrollment.lease.expiresAt });
  const envelope = (lease: Lease, kind: 'paired-lan-send' | 'paired-lan-receipt', { scope: _, ...message }: FrozenCodeSend) =>
    JSON.stringify({ kind, binding: binding(lease), message });
  async function ask(lease: Lease, kind: 'paired-lan-send' | 'paired-lan-receipt', input: FrozenCodeSend): Promise<CodeSendReply> {
    const reply = await post(lease, PAIRED_LAN_WRITE_PATH, envelope(lease, kind, input));
    if (reply.status === 401 || reply.status === 403) return { state: 'denied', reason: 'Refused.' };
    return reply.status === 200 ? HostWriteReplySchema.parse(JSON.parse(reply.body)) : { state: 'unavailable' };
  }
  const route = (lease: Lease): CodeSendRoute => ({ kind: 'lan',
    send: input => ask(lease, 'paired-lan-send', input), receipt: input => ask(lease, 'paired-lan-receipt', input) });

  let count = 0;
  const message = (who: Device, target = targets[0]!, prompt = 'Fixture message') => freezeCodeSend(
    { accountId, computerId, deviceId: who.group, protocol: 1 }, {
      id: `01900000-0000-7000-a000-${String(++count).padStart(12, '0')}`, kind: 'code', ...target, prompt,
      senderKind: 'human', queue: true, stream: true, expectedConversationRevision: '0',
    }, hash);

  return { phone, desktop, targets, starts, lanes, queue, logs, workspaces, admission, takeControl, enroll, route, post,
    binding, envelope, message, removed, runtime,
    get service() { return service; },
    advance: (ms: number) => { offset += ms; },
    accepted: (id: string) => logs.read(id).frames.filter(frame => frame.type === 'accepted').length,
    async restartAgent() { await listener!.close(); await startAgent(); } };
}

const state = async (reply: Promise<CodeSendReply>) => (await reply).state;

test('a message that arrives over Wi-Fi and the relay runs once', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone);
  assert.deepEqual(lease.enrollment.lease.write, { worktrees: f.targets.slice(0, 1) });
  const route = f.route(lease), frozen = f.message(f.phone);
  assert.equal(await state(route.send(frozen)), 'receipt');
  await f.lanes.drain();
  assert.equal(await state(route.send(frozen)), 'receipt');
  f.queue.enqueue(JSON.parse(frozen.body));
  await f.lanes.drain();
  assert.deepEqual(f.starts, [frozen.id]);
  assert.equal(f.accepted(frozen.id), 1);
});

test('after a lost Wi-Fi reply the client asks for a receipt and does not send again', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lan = f.route(await f.enroll(f.phone)), frozen = f.message(f.phone);
  let resent = 0;
  const reply = await deliverFrozenCode(frozen, {
    recovering: false, save: async () => {},
    current: () => ({ scope: frozen.scope, repoId, workerId: frozen.workerId, revision: frozen.revision }),
    routes: [
      { ...lan, async send(input) { await lan.send(input); return { state: 'unavailable' }; } },
      { kind: 'relay',
        async receipt(input) {
          const { delivery } = await f.workspaces.command({ action: 'delivery-status', repoId: input.repoId,
            workerId: input.workerId, requestId: input.id });
          return { state: 'receipt', value: delivery! };
        },
        async send() { resent++; return { state: 'unavailable' }; } },
    ],
  });
  await f.lanes.drain();
  assert.equal(reply.state, 'receipt');
  assert.equal(resent, 0);
  assert.deepEqual(f.starts, [frozen.id]);
});

test('another device taking control ends the first one\'s sends, and only the holder is granted them', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone), phone = f.route(lease);
  assert.equal(await state(phone.send(f.message(f.phone))), 'receipt');
  await f.lanes.drain();
  assert.equal((await f.enroll(f.desktop)).enrollment.lease.write, undefined);

  f.takeControl(f.desktop);
  const refused = f.message(f.phone);
  assert.equal(await state(phone.send(refused)), 'denied');
  assert.equal(await state(phone.receipt(refused)), 'denied');
  assert.equal(await state(f.route(await f.enroll(f.desktop)).send(f.message(f.desktop))), 'receipt');

  f.takeControl(f.phone);
  // Control came back in a new tenure, so the old grant judges nothing until the phone enrolls again.
  assert.equal(await state(phone.send(refused)), 'unavailable');
  assert.equal(await state(f.route(await f.enroll(f.phone)).send(refused)), 'receipt');
  await f.lanes.drain();
  assert.equal(f.starts.length, 3);
});

test('a removed device, a changed pairing and an expired lease end sends', macOnly, async t => {
  for (const end of ['removed', 'pairing', 'expired'] as const) {
    const f = await computer(t);
    f.takeControl(f.phone);
    const route = f.route(await f.enroll(f.phone)), frozen = f.message(f.phone);
    if (end === 'removed') {
      f.removed.add(f.phone.record);
      await f.service.refresh();
    } else if (end === 'pairing') f.runtime.generation = 'b'.repeat(64);
    else f.advance(PAIRED_LAN_LEASE_MS + 1);
    assert.equal(await state(route.send(frozen)), 'denied', end);
    assert.equal(await state(route.receipt(frozen)), 'denied', end);
    assert.deepEqual(f.starts, [], end);
  }
});

test('an agent restart ends sends and keeps reads, and a drain judges nothing', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone), frozen = f.message(f.phone);
  void f.admission.pause();
  assert.equal(await state(f.route(lease).send(frozen)), 'unavailable');
  f.admission.resume();
  await f.restartAgent();
  const probe = await f.post(lease, '/v1/paired-reads',
    JSON.stringify({ kind: 'paired-lan-probe', scope: lease.enrollment.pair.peer }));
  assert.equal(probe.status, 200);
  assert.equal(await state(f.route(lease).send(frozen)), 'unavailable');
  assert.equal(await state(f.route(lease).receipt(frozen)), 'unavailable');
  assert.deepEqual(f.starts, []);
});

test('a read lease never permits a send', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone, null);
  assert.equal(lease.enrollment.lease.write, undefined);
  const frozen = f.message(f.phone);
  assert.equal(await state(f.route(lease).send(frozen)), 'unavailable');
  // Nor through the read path, which knows no write kinds.
  assert.equal((await f.post(lease, '/v1/paired-reads', f.envelope(lease, 'paired-lan-send', frozen))).status, 403);
  await f.lanes.drain();
  assert.deepEqual(f.starts, []);
});

test('a Worker outside the list and a request naming another lease are refused', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone);
  assert.equal(await state(f.route(lease).send(f.message(f.phone, f.targets[1]))), 'denied');
  const other = await f.post(lease, PAIRED_LAN_WRITE_PATH, JSON.stringify({
    ...JSON.parse(f.envelope(lease, 'paired-lan-send', f.message(f.phone))),
    binding: { ...f.binding(lease), leaseId: randomUUID() } }));
  assert.equal(other.status, 403);
  assert.deepEqual(f.starts, []);
});

test('a send may be 256 KiB and a read stays at 16 KiB', macOnly, async t => {
  const f = await computer(t);
  f.takeControl(f.phone);
  const lease = await f.enroll(f.phone);
  // The longest prompt Code accepts, well past what a read may carry.
  const large = f.message(f.phone, f.targets[0], '€'.repeat(8000));
  const body = f.envelope(lease, 'paired-lan-send', large);
  assert.ok(Buffer.byteLength(body) > 16 * 1024);
  const full = body + ' '.repeat(PAIRED_LAN_WRITE_BYTES - Buffer.byteLength(body));
  assert.equal((await f.post(lease, PAIRED_LAN_WRITE_PATH, full + ' ').catch(() => ({ status: 413 }))).status, 413);
  assert.deepEqual(f.starts, []);
  assert.equal(HostWriteReplySchema.parse(JSON.parse((await f.post(lease, PAIRED_LAN_WRITE_PATH, full)).body)).state, 'receipt');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [large.id]);
  assert.equal((await f.post(lease, '/v1/paired-reads', ' '.repeat(16 * 1024 + 1)).catch(() => ({ status: 413 }))).status, 413);
});

test('with either switch off a write offer gets a read lease', macOnly, async t => {
  for (const [switches, status] of [[{ agent: false }, 404], [{ api: false }, 200]] as const) {
    const f = await computer(t, switches);
    f.takeControl(f.phone);
    const lease = await f.enroll(f.phone);
    assert.equal(lease.enrollment.lease.write, undefined);
    const reply = await f.post(lease, PAIRED_LAN_WRITE_PATH, f.envelope(lease, 'paired-lan-send', f.message(f.phone)));
    assert.equal(reply.status, status);
    assert.equal(await state(f.route(lease).send(f.message(f.phone))), 'unavailable');
    assert.deepEqual(f.starts, []);
  }
});
