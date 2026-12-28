import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign, X509Certificate, type KeyObject } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { request as https } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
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
import { LanEnrollment, lanProofMessage, PAIRED_LAN_LEASE_MS, type LanOffer } from '../../packages/shared/dist/pairedLanEnrollment.js';
import { PAIRED_LAN_READ_PATH, pairedLanReadClient } from '../../packages/shared/dist/pairedLanReads.js';
import { PAIRED_LAN_WRITE_PATH } from '../../packages/shared/dist/pairedLanWrites.js';
import {
  freezeCodeSend, HostWriteReplySchema, RELAY_CODE_CONTROLLER_TYPE,
  type CodeSendReply, type CodeSendRoute, type FrozenCodeSend, type HostWriteWorktree,
} from '../../packages/shared/src/index.js';

export const macOnly = { skip: process.platform !== 'darwin' && 'macOS protected path checks required', timeout: 30_000 };
export const apiUrl = 'https://api.lucidity.build';
export const accountId = 'fixture-account', computerId = 'fixture-computer', version = '1.0.0', repoId = 'fixture/repo';
const hostRecord = randomUUID(), generation = 'a'.repeat(64);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const device = (name: string) => ({ name, record: randomUUID(), group: randomUUID(),
  credential: { credential: 'synthetic-' + name, installationProof: hash(name) } });
export type Device = ReturnType<typeof device>;
export type Lease = { enrollment: LanEnrollment; key: KeyObject };

/** The hosted enrollment control, the agent's enrollment, listener, door, gate, queue and SQLite,
 * with synthetic identities, a fake relay frame and a fake provider. Everything is on loopback. */
export async function computer(t: TestContext,
  switches: { api?: boolean; agent?: boolean; conversations?: boolean } = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'lan-writes-'));
  const teardown: (() => unknown)[] = [() => rm(root, { recursive: true, force: true })];
  t.after(async () => { for (const step of teardown.reverse()) await step(); });
  const repo = join(root, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  /** A saved Worktree, as the agent records one. Saving it again changes its state. */
  function worktree(index: number, state = 'ready'): HostWriteWorktree {
    const workerId = `01900000-0000-7000-8000-00000000000${index}`, path = join(root, `worker-${index}`);
    mkdirSync(path, { recursive: true });
    logs.runtime.set('workers', workerId, { workerId, repoId, path, title: `Fixture ${index}`, state,
      workspaceId: workerId, conversationId: workerId, createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString() });
    return { repoId, workerId };
  }
  const targets = [worktree(1), worktree(2)];
  /** The computer's in-place setting, which decides whether Main may be read. */
  const settings = { allowInPlace: true };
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
  /** Set to drop the pairing, as unpairing the computer does. */
  const pairingState = { unpaired: false };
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
      const found = [phone, desktop].find(item =>
        item.record === record && !removed.has(record) && !pairingState.unpaired);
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
  const conversations = { list: () => workspaces.offlineConversations(settings.allowInPlace),
    find: (target: { repoId: string; workerId?: string }) => workspaces.offlineConversation(target, settings.allowInPlace) };
  const allow = { writes: switches.agent ?? true, conversations: switches.conversations ?? false };
  /** A new agent process: the saved journal, and nothing that was only in memory. */
  async function startAgent() {
    service = pairedLanEnrollment({ enabled: true, apiUrl, signal: stopping.signal, fetch: fetcher, now,
      store: await PairedLanLeaseStore.open(identity.directory), issue: pairedLanIssuer(identity.issuer),
      identity: () => ({ credential: 'synthetic-host', installationProof: 'f'.repeat(64) }), current: () => runtime,
      authorize: () => now() + PAIRED_LAN_LEASE_MS, ...(allow.writes ? { writes: door } : {}),
      ...(allow.conversations ? { conversations } : {}) });
    // A restart keeps the port the saved leases name.
    const started = await service.startReads({ enabled: true, address: '127.0.0.1', port: listener?.port ?? 0, identity: identity.tls,
      sources: { config: () => { throw Error('unused'); }, history: scope => workspaces.readScopedHistory(scope) } });
    assert.ok(started);
    listener = started;
    runtime.endpoint.port = started.port;
  }
  await startAgent();
  teardown.push(() => listener!.close());

  const control = (who: Device, path: string, method: string, body?: unknown) => app.request(path || '/', { method,
    headers: { Authorization: 'Bearer ' + who.credential.credential, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  async function enroll(who: Device, write: HostWriteWorktree[] | null = targets.slice(0, 1),
    asked: Partial<Pick<LanOffer, 'read' | 'conversations'>> = {}): Promise<Lease> {
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    // The agent's earlier poll is how the control plane knows it can read a write offer.
    await service.refresh();
    const created = await control(who, '', 'POST', { computerId, release: 'client-release', read: { settings: true }, ...asked,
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

  /** The client every platform uses, over this Mac's loopback. */
  async function reader(lease: Lease, signal = AbortSignal.timeout(10_000)) {
    const client = pairedLanReadClient(lease.enrollment.endpoint, {
      resolveLocal: async () => ['127.0.0.1'],
      post: (_endpoint, body) => post(lease, PAIRED_LAN_READ_PATH, body),
    });
    return client.probe(lease.enrollment.pair.peer, signal,
      { leaseId: lease.enrollment.lease.id, expiresAt: lease.enrollment.lease.expiresAt });
  }

  return { phone, desktop, targets, starts, lanes, queue, logs, workspaces, admission, takeControl, enroll, route, post,
    binding, envelope, message, removed, runtime, worktree, settings, pairingState, allow, reader, app, fetcher, control,
    identity, now,
    get service() { return service; },
    advance: (ms: number) => { offset += ms; },
    accepted: (id: string) => logs.read(id).frames.filter(frame => frame.type === 'accepted').length,
    async restartAgent() { await listener!.close(); await startAgent(); } };
}

