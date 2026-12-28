import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { TestContext } from 'node:test';
import { createHostReadControl } from '../../apps/api/src/room/hostReadControl.js';
import { RelayCodeControllerPublisher } from '../../apps/api/src/room/codeController.js';
import { RoomRegistry, type PeerSocket } from '../../apps/api/src/room/registry.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { conversationKey } from '../../apps/daemon/src/runtimeStore.js';
import { startDaemonHostWrites } from '../../apps/daemon/src/hostWrites/host.js';
import { LaneQueue } from '../../apps/daemon/src/queue.js';
import { createDirectWriteDoor } from '../../apps/daemon/src/room/directWriteDoor.js';
import { RelayCodeController } from '../../apps/daemon/src/room/relayCodeController.js';
import type { CodeUploads } from '../../apps/daemon/src/room/verifiedCodeAdmission.js';
import { DurableTurnQueue } from '../../apps/daemon/src/room/turnQueue.js';
import { TurnLogStore } from '../../apps/daemon/src/turnLog.js';
import { WorkAdmission } from '../../apps/daemon/src/updates/admission.js';
import { FileDeliveryStore } from '../../apps/desktop/src/deliveryStore.js';
import type { HostReadRequest, HostReadResult } from '../../apps/desktop/src/hostReadClient.js';
import { DesktopHostWrites, KeptHostWrites } from '../../apps/desktop/src/hostWrites.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import { RemoteWorkbench, type WorkbenchConnection } from '../../apps/desktop/src/workbench.js';
import {
  HOSTED_API_URL, HOST_WRITE_CONTROL_PATH, HostWriteEvidenceSchema, HostWriteOfferSchema, SAME_HOST_MAIN_FEATURE,
  type HostWriteEvidence,
} from '../../packages/shared/src/index.js';
import { RoomClient, type ClientSocket } from '../../packages/shared/src/roomClient.js';
import { allowLocalSocket, allowLoopbackPort } from './no-network.mjs';
import { createPairedLanEnrollmentControl } from '../../apps/api/src/routes/pairedLanEnrollmentControl.js';
import { pairedLanIssuer } from '../../apps/daemon/src/pairedLan/certificates.js';
import { pairedLanEnrollment } from '../../apps/daemon/src/pairedLan/enrollment.js';
import { lanIdentityBinding, openLanIdentity } from '../../apps/daemon/src/pairedLan/identity.js';
import { PairedLanLeaseStore } from '../../apps/daemon/src/pairedLan/leaseStore.js';
import { desktopPairedLan } from '../../apps/desktop/src/pairedLanDesktop.js';
import { PAIRED_LAN_LEASE_MS } from '../../packages/shared/src/pairedLanEnrollment.js';
import { softwareHelper } from './softwareLanHelper.js';
import { AgentControls } from '../../apps/daemon/src/agentControls.js';
import { answerControl, dispatchRequest, type DispatchDeps } from '../../apps/daemon/src/room/client.js';
import type { AgentExecutor } from '../../packages/runtime/src/index.js';

export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const until = async (check: () => boolean, label: string, ms = 4000) => {
  const end = performance.now() + ms;
  while (!check()) {
    assert.ok(performance.now() < end, `Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};
export const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const version = '0.18.0', protocol = 1, repoId = 'fixture/repo';
const account = { id: '10000000-0000-4000-8000-000000000001', name: 'Synthetic', email: 'synthetic@example.com' };
const computerId = 'synthetic-mac';
const desktop = { installationId: 'synthetic-desktop', group: '20000000-0000-4000-8000-000000000002' };
export const phone = { installationId: 'synthetic-phone', group: '30000000-0000-4000-8000-000000000003' };
const desktopCredential = 'luc_pc_' + 'c'.repeat(64), computerKey = 'luc_pc_' + 'd'.repeat(64);
const desktopProof = 'ab'.repeat(32), computerProof = 'cd'.repeat(32);
const pairedAt = new Date(0).toISOString();
const config = {
  chatProvider: 'claude', codeProvider: 'claude', chatModel: 'sonnet', codeModel: 'opus', chatEffort: 'low', codeEffort: 'high',
  reflect: false, allowInPlace: false, briefingTime: '08:00', weeklyReview: false, weeklyReviewDay: 0, weeklyReviewTime: '18:00',
  delivery: 'stdout', machineName: 'Fixture', timezone: null, capabilities: { tasks: false, memory: false, connected: false },
  agentMode: 'off', apiUrl: 'http://fixture', chatPort: 4849, shellCwd: '/fixture', vaultPath: '/fixture', notesPath: null,
  workspaceRoot: null, repos: [{ id: repoId, path: '/fixture/repo' }], repoRoots: [], hasOauthToken: false,
};

type Frame = Record<string, unknown>;

/** One synthetic Mac: the real daemon gate, queue, SQLite and same-Mac socket, the real Desktop
 * workbench, room client and outbox, the relay's controller arbiter and write-control route,
 * an in-memory relay and a fake provider. */
export async function hostWriteFixture(t: TestContext, count = 1,
  /** `keep` gives Desktop this Mac's chat list, as offline reads do, and says whether it keeps
   * offers. `main` lets the computer code in Main. `older` is a side from before Main offers. */
  options: { keep?: boolean; main?: boolean; older?: 'computer' | 'service';
    wifi?: { writes?: boolean; sameMac?: boolean; refused?: boolean } } = {}) {
  const { wifi } = options;
  const root = await mkdtemp('/private/tmp/lucidity-host-write.');
  // One hook, so Desktop stops using the socket before it is closed and disallowed.
  const teardown: (() => unknown)[] = [() => rm(root, { recursive: true, force: true })];
  t.after(async () => { for (const step of teardown.reverse()) await step(); });
  const repo = join(root, 'repo');
  mkdirSync(join(repo, '.git'), { recursive: true });
  const secret = (file: string, value: string) => writeFileSync(join(root, file), value, { mode: 0o600 });
  secret('config.json', JSON.stringify({ apiUrl: HOSTED_API_URL, apiKey: computerKey }));
  secret('computer-id', computerId);
  secret('computer-installation-proof', computerProof);
  const installed = { apiUrl: HOSTED_API_URL, apiKey: computerKey, computerId, protocol, version, installationProof: computerProof };

  let offset = 0, booted = 0;
  const now = () => Math.floor(performance.timeOrigin + performance.now()) + offset;
  const machineUptime = () => uptime() + booted / 1000;

  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  const workers = Array.from({ length: count }, (_, index) => `01900000-0000-7000-8000-${String(index + 1).padStart(12, '0')}`);
  for (const [index, workerId] of workers.entries()) {
    const path = join(root, `worker-${index}`);
    mkdirSync(path);
    logs.runtime.set('workers', workerId, { workerId, repoId, path, title: `Fixture ${index}`, state: 'ready',
      workspaceId: workerId, conversationId: conversationKey({ kind: 'code', repoId, workerId }),
      createdAt: pairedAt, updatedAt: pairedAt });
  }
  const workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: repoId, path: repo }]);
  const machine = { ...config, allowInPlace: !!options.main };
  const admission = new WorkAdmission(), lanes = new LaneQueue();
  admission.resume();
  /** Every entry to the fake provider, and every durable admission. */
  const starts: string[] = [];
  const requests = new Map<string, Record<string, unknown>>();
  const rooms = new RoomRegistry();
  const publisher = new RelayCodeControllerPublisher(rooms, () => true, now);
  let daemonOnline = false, desktopOnline = true;
  /** Code requests that reached the computer through the relay. */
  const relayed: string[] = [];
  const relayReceipts: string[] = [];
  /** Requests whose frames the computer put on the relay, where every other client reads them. */
  const published = new Set<string>();
  let socket: (ClientSocket & { deliver(frame: Frame): void }) | undefined;
  const toDesktop = (frame: Frame) => socket?.deliver(frame);
  const queue = new DurableTurnQueue({
    dir: logs.queueDirectory(), logs, admission, lanes,
    sendRaw: frame => {
      if (!daemonOnline) return;
      published.add((frame as Frame).requestId as string);
      if (!hooks.dropTurnFrames) toDesktop(frame as Frame);
    },
    async execute(request) {
      starts.push(request.id);
      requests.set(request.id, request as Record<string, unknown>);
      if (hooks.execute) return hooks.execute(request.id);
      logs.append(request.id, { type: 'done', requestId: request.id, text: 'Fixture reply', sessionId: 'fixture-session' });
    },
  });
  teardown.push(async () => { queue.stop(); await lanes.drain(); logs.close(); });

  // The hosted write-control route, with synthetic identities behind it.
  const binding = () => ({ accountId: account.id, deviceId: desktop.installationId, desktop: hash(desktopCredential),
    desktopProof: hash(desktopProof), computerId, host: hash(computerKey), hostProof: hash(computerProof), pairedAt,
    version, protocol, controllerDeviceId: desktop.group });
  const control = createHostReadControl<HostWriteEvidence>({
    enabled: () => true, now,
    contract: { offer: HostWriteOfferSchema, evidence: HostWriteEvidenceSchema, maxSize: 48_000 },
    desktop: async () => binding(),
    host: async () => ({ accountId: account.id, principal: hash(computerKey) }),
    current: async () => true,
  });
  /** Offers the service was asked to take. */
  const offered: Frame[] = [];
  /** Daemon polls that were handed an offer. */
  let served = 0;
  const controlFetch = (async (url: string | URL, init?: RequestInit) => {
    assert.equal(new URL(url).pathname, HOST_WRITE_CONTROL_PATH);
    if (init?.body) {
      const offer = JSON.parse(init.body as string) as Frame;
      offered.push(offer);
      if (options.older === 'service' && 'checkouts' in offer) return new Response(null, { status: 400 });
    }
    const response = await control.request('/', init);
    if (!init?.method && response.status === 200) served++;
    return response;
  }) as typeof fetch;

  const door = createDirectWriteDoor({ accepting: () => admission.accepting, inPlace: () => machine.allowInPlace, now });
  const controller = new RelayCodeController(computerId, protocol, version,
    { now, workspaces, logs, queue, admission, retainHolder: true, authority: door.authority,
      uploads: async request => hooks.uploads?.(request.id) });
  /** Test hook around the gate's send and receipt, to lose replies or move the relay mid-request. */
  const hooks: { send?: <T>(run: () => Promise<T>) => Promise<T>; silent?: boolean; dropTurnFrames?: boolean;
    uploads?: (id: string) => Awaited<ReturnType<CodeUploads>>; execute?: (id: string) => Promise<void> } = {};
  /** Turns a fixture left running, which Stop can abort. */
  const inFlight = new Map<string, AbortController>();
  const steered: string[] = [];
  const controls = new AgentControls([{ name: 'claude',
    steer: async (_id: string, prompt: string) => { steered.push(prompt); } } as unknown as AgentExecutor]);
  const handle = (raw: string, send: (frame: unknown) => void) => dispatchRequest(raw, { send, admission, turnLogs: logs,
    turnQueue: queue, controls, workspaces, inFlight, recordAcceptance: true,
    sendRaw: (frame: unknown) => { if (daemonOnline) toDesktop(frame as Frame); return daemonOnline; } } as unknown as DispatchDeps);
  door.attach({
    act: request => answerControl(request, handle, () => {}),
    get fence() { return controller.gate.fence; },
    holder: () => controller.holder(),
    route: (kind: 'same-host' | 'lan' | 'relay', sessionId: string) => {
      const route = controller.gate.route(kind, sessionId);
      return { ...route, send: (input: Parameters<typeof route.send>[0]) =>
        hooks.send ? hooks.send(() => route.send(input)) : route.send(input) };
    },
  });
  const calls: string[] = [];
  const signal = new AbortController();
  const errors: unknown[] = [];
  const releases: (() => unknown)[] = [];
  /** Times the agent read a turn for Desktop over the same-Mac socket. */
  let outputReads = 0;
  const turnLogs = { runtime: logs.runtime,
    read: (id: string, after?: number) => { outputReads++; return logs.read(id, after); } } as TurnLogStore;
  const startHost = async (next = installed) => {
    const started = await startDaemonHostWrites({ enabled: true, root, installed: next, door, turnLogs,
      signal: signal.signal, fetch: controlFetch, now, pollMs: 20, onError: error => errors.push(error) });
    assert.ok(started);
    releases.push(allowLocalSocket(started.socketPath));
    return started;
  };
  let host = await startHost();

  // The relay side of the two clients.
  const peer = (send: (frame: Frame) => void): PeerSocket => ({ send: data => send(JSON.parse(String(data)) as Frame), close() {} });
  const phoneSocket = peer(() => {});
  let desktopSocket: PeerSocket = peer(toDesktop), daemonSocket: PeerSocket | undefined;
  const presence = () => ({ type: 'presence', readOnly: false, daemonConnected: daemonOnline,
    computer: { id: computerId, name: 'Fixture Mac', pairedAt, lastSeenAt: pairedAt },
    runtime: { protocol, appVersion: version, managedUpdates: 1, features: ['code', 'durable-delivery', 'image-uploads', 'file-attachments', 'message-replies', 'steer', 'queue-control', 'queue-status', 'queue-pause', 'queue-batch',
      ...(options.older === 'computer' ? [] : [SAME_HOST_MAIN_FEATURE])],
      permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' },
      providers: { claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' } } },
    ...rooms.controlPresence(account.id, desktopSocket) });
  const announce = () => { if (desktopOnline) toDesktop(presence()); };
  const joinClient = (socket: PeerSocket, device: typeof desktop) => {
    rooms.join(account.id, 'phone', socket, { deviceId: device.installationId, automaticControl: true });
    publisher.registerAccess(socket, { deviceId: device.group, installationId: device.installationId });
  };
  const input = (socket: PeerSocket) => {
    rooms.activity(account.id, socket, 'input');
    if (daemonOnline) publisher.publish(account.id);
    announce();
  };

  const daemonUp = () => {
    if (daemonOnline) return;
    daemonOnline = true;
    daemonSocket = peer(frame => controller.accept(frame));
    const nonce = randomUUID();
    controller.opened();
    controller.connected(nonce);
    rooms.join(account.id, 'daemon', daemonSocket);
    publisher.attach(account.id, daemonSocket, { computerId, protocol, nonce, version });
    host.setRelayAvailable(true);
    announce();
  };
  const daemonDown = () => {
    if (!daemonOnline) return;
    daemonOnline = false;
    rooms.leave(account.id, 'daemon', daemonSocket!);
    controller.disconnect();
    host.setRelayAvailable(false);
    announce();
  };
  const desktopDown = () => {
    if (!desktopOnline) return;
    desktopOnline = false;
    const closing = socket;
    socket = undefined;
    rooms.leave(account.id, 'phone', desktopSocket);
    if (daemonOnline) publisher.publish(account.id);
    closing?.onclose?.({ code: 1006 });
  };
  /** Only Desktop's link is lost, without a goodbye, and the relay sees it go. */
  const desktopLost = () => {
    const lost = desktopSocket;
    desktopOnline = false;
    const closing = socket;
    socket = undefined;
    rooms.leave(account.id, 'phone', lost);
    publisher.dropped(account.id, lost, 1006);
    if (daemonOnline) publisher.publish(account.id);
    closing?.onclose?.({ code: 1006 });
  };
  const desktopUp = () => { desktopOnline = true; };

  const receive = async (envelope: Frame) => {
    // A link that looks connected and carries nothing.
    if (hooks.silent) return;
    if (envelope.type === 'client_activity') {
      rooms.activity(account.id, desktopSocket, envelope.state as 'input');
      if (daemonOnline) publisher.publish(account.id);
      return announce();
    }
    if (envelope.t === 'ka') return toDesktop({ t: 'kb' });
    if (envelope.type === 'client_hello') return;
    const request = (envelope.type === 'client_command' ? envelope.request : envelope) as Frame;
    const reply = (body: Frame) => toDesktop({ requestId: request.id, ...body });
    // As on the relay, an action from a device without control takes it.
    if (envelope.type === 'client_command' && envelope.claimAttention !== false) input(desktopSocket);
    if (!daemonOnline) return;
    if (request.kind === 'repos') return reply({ kind: 'repos', repos: [{ id: repoId, branch: 'main', allowInPlace: machine.allowInPlace }] });
    if (request.kind === 'getConfig') return reply({ kind: 'config', config: machine });
    if (request.kind === 'workspaces') {
      const command = request.command as Frame;
      if (command.action === 'delivery-status') relayReceipts.push(command.requestId as string);
      try {
        return reply({ kind: 'workspaces', snapshot: await workspaces.command(request.command as never, request.id as string) });
      } catch (error) { return reply({ type: 'error', message: (error as Error).message }); }
    }
    if (request.kind === 'pull') {
      if (!hooks.dropTurnFrames)
        for (const frame of logs.read(request.targetId as string, request.sinceSeq as number).frames) toDesktop(frame as Frame);
      return;
    }
    if (request.kind === 'code') {
      relayed.push(request.id as string);
      return queue.enqueue(request as never);
    }
    reply({ type: 'error', message: 'Not part of this fixture.' });
  };
  const connect = (): ClientSocket => {
    let open = desktopOnline;
    const next: ClientSocket & { deliver(frame: Frame): void } = {
      readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null,
      send: data => { if (socket === next) void receive(JSON.parse(data) as Frame); },
      close: () => { next.readyState = 3; },
      deliver: frame => queueMicrotask(() => { if (socket === next) next.onmessage?.({ data: JSON.stringify(frame) }); }),
    };
    setTimeout(() => {
      open &&= desktopOnline;
      if (!open) return next.onclose?.({ code: 1006 });
      desktopSocket = peer(toDesktop);
      next.readyState = 1;
      next.onopen?.({});
      joinClient(desktopSocket, desktop);
      if (daemonOnline) publisher.publish(account.id);
      next.deliver(presence());
    }, 5);
    return socket = next;
  };

  let request = 0;
  const openClient = () => new RoomClient({ url: 'https://fixture.invalid/api/room', deviceId: desktop.installationId,
    automaticControl: true, release: 'fixture-release', retryMs: 20, socket: connect,
    requestId: () => `01900000-0000-7000-9000-${String(++request).padStart(12, '0')}` });
  let client = openClient();
  const otherAccount = randomUUID();
  let signedIn = true, signedInAs = account;
  const view = (): ConnectionView => ({ auth: signedIn ? 'signed-in' : 'signed-out', account: signedIn ? signedInAs : undefined,
    connected: client.connected, presence: client.presence, workReady: true,
    localComputerId: wifi && !wifi.sameMac ? 'another-mac' : computerId,
    device: { id: desktop.installationId, name: 'Synthetic desktop', kind: 'desktop' } } as ConnectionView);
  /** Stands in for safeStorage, so nothing real is touched. */
  const sealed: { available: boolean; readable: boolean; beforeEncrypt?: () => Promise<void> } = { available: true, readable: true };
  const scramble = (value: Buffer) => Buffer.from(value.map(byte => byte ^ 0x5a));
  mkdirSync(join(root, 'desktop-keep'));
  const keptPath = join(root, 'desktop-keep', 'host-write.enc');
  const kept = new KeptHostWrites(join(root, 'desktop-keep'), { available: async () => sealed.available,
    encrypt: async value => { await sealed.beforeEncrypt?.(); return scramble(Buffer.from(value)); },
    decrypt: async value => { assert.ok(sealed.readable, 'Fixture cannot decrypt'); return scramble(value).toString('utf8'); } });
  let pairingProof = computerProof;
  const openWrites = () => new DesktopHostWrites({ apiUrl: HOSTED_API_URL, release: 'fixture-release',
    directory: join(root, 'offline-writes'), now, uptime: machineUptime, kept: options.keep ? kept : undefined,
    current: () => ({ view: view(), credential: signedIn ? desktopCredential : undefined }),
    localLink: async () => ({ id: computerId, proof: pairingProof }),
    fetch: (url, init) => { calls.push('offer'); return controlFetch(url, init); } });
  let writes = openWrites();
  const registration = { credential: desktopCredential, deviceId: desktop.installationId, installationProof: desktopProof,
    link: { id: computerId, proof: computerProof } };
  const encryption = { available: async () => true, encrypt: async (value: string) => Buffer.from(value),
    decrypt: async (data: Buffer) => data.toString('utf8') };
  const outbox = new FileDeliveryStore(join(root, 'desktop'), encryption);
  /** When Desktop saw each message accepted, which is when it drops its saved copy. */
  const acceptedAt = new Map<string, number>(), ids = new Map<string, string>();
  const store = {
    list: (identity: string) => outbox.list(identity),
    put: (delivery: Parameters<typeof outbox.put>[0]) => {
      if (delivery.request.kind === 'code') ids.set(delivery.request.prompt, delivery.request.id);
      return outbox.put(delivery);
    },
    remove: (identity: string, id: string) => { acceptedAt.set(id, performance.now()); return outbox.remove(identity, id); },
  };
  const lan = wifi && await pairedWifi(wifi.writes ?? true);
  /** The hosted enrollment control, the agent's enrollment and listener on loopback, and Desktop's
   * own client with a software key in place of the Secure Enclave helper. */
  async function pairedWifi(sending: boolean) {
    const hostRecord = randomUUID(), deviceRecord = randomUUID(), generation = 'e'.repeat(64);
    const identity = await openLanIdentity(root, lanIdentityBinding(['send-fixture']));
    /** Whether the hosted control grants sending, and what it has been asked. */
    const asked = { offers: 0, polls: 0 }, sends = { allowed: !wifi?.refused };
    const app = createPairedLanEnrollmentControl({
      enabled: () => true, writes: () => sends.allowed, now,
      async authenticate(c, role) {
        const auth = c.req.header('Authorization');
        if (role === 'host' && auth === 'Bearer ' + computerKey)
          return { accountId: account.id, deviceRecord: hostRecord, generation, computerId };
        if (role === 'client' && auth === 'Bearer ' + desktopCredential) return { accountId: account.id, deviceRecord };
      },
      pairing: async () => ({ host: hostRecord, generation, computerId, deviceId: desktop.installationId,
        controllerDeviceId: desktop.group, clientRelease: 'fixture-release' }),
      compatibility: () => ({ protocol, daemonRelease: version }),
    });
    const fetcher: typeof fetch = async (url, init) => {
      const { pathname, search } = new URL(String(url));
      const path = pathname.replace('/api/paired-lan-enrollment', '');
      // Only a client posts to the root, to ask for a lease.
      if (init?.method === 'POST' && !path) asked.offers++;
      const response = await app.request((path || '/') + search, init);
      if (path === '/pending') asked.polls++;
      return response;
    };
    const runtime = { accountId: account.id, computerId, protocol, daemonRelease: version, generation,
      endpoint: { hostname: identity.hostname, port: identity.port }, serverCertificate: identity.serverCertificate,
      revision: 'initial' };
    const agent = pairedLanEnrollment({ enabled: true, apiUrl: HOSTED_API_URL, signal: signal.signal, fetch: fetcher, now,
      store: await PairedLanLeaseStore.open(identity.directory), issue: pairedLanIssuer(identity.issuer),
      identity: () => ({ credential: computerKey, installationProof: computerProof }), current: () => runtime,
      authorize: () => now() + PAIRED_LAN_LEASE_MS, writes: door });
    const listener = await agent.startReads({ enabled: true, address: '127.0.0.1', port: 0, identity: identity.tls,
      sources: { config: () => { throw Error('unused'); }, history: scope => workspaces.readScopedHistory(scope) } });
    assert.ok(listener);
    runtime.endpoint.port = listener.port;
    releases.push(allowLoopbackPort(listener.port));
    const poll = setInterval(() => void agent.refresh()?.catch(() => {}), 25);
    // Until the computer has polled once, the control does not know it can grant sending.
    await until(() => asked.polls > 0, 'the computer to ask for requests');
    const helper = softwareHelper();
    const reads = desktopPairedLan({ apiUrl: HOSTED_API_URL, release: 'fixture-release', directory: root,
      helper: helper.helper, fetch: fetcher, encryption, view, now, writes: sending,
      credential: () => signedIn ? desktopCredential : undefined, installationProof: () => desktopProof });
    teardown.push(() => { clearInterval(poll); reads.close(); return listener.close(); });
    return { reads, network: helper.network, asked, sends };
  }
  const mainRevision = () => workspaces.editorWorkspace({ repoId, checkout: true }).revision;
  /** The agent's saved conversations, as offline reads serve them. */
  const read = async (asked: HostReadRequest): Promise<HostReadResult> => {
    if (asked.kind === 'discoverWorkspaces') return { status: 'ready', computerId, response: { kind: 'workspaceDiscovery',
      requestId: asked.id, workspaces: [
        ...workers.map((workerId, index) => ({ repoId, workerId, label: `Fixture ${index}`, revision: '0' })),
        ...(options.main ? [{ repoId, label: 'Main', revision: mainRevision() }] : [])] } };
    assert.ok(asked.kind === 'workspaces');
    return { status: 'ready', computerId, response: { kind: 'workspaces', requestId: asked.id,
      snapshot: await workspaces.command(asked.command as never, asked.id) as never } };
  };
  const connection: WorkbenchConnection & { hostWrites: DesktopHostWrites } = {
    get view() { return view(); }, get client() { return client; }, get hostWrites() { return writes; }, pairedLan: lan?.reads,
    ...(lan && !wifi?.sameMac ? { hostReads: { read: lan.reads.read } }
      : options.keep === undefined ? {} : { hostReads: { read } }),
    subscribe: listener => client.subscribe(event => {
      void writes.update(registration);
      lan?.reads.observeControl(view());
      listener(event);
    }),
  };
  client.subscribe(() => {});
  const openWorkbench = () => new RemoteWorkbench(connection, () => {}, () => true, { store, retryMs: 25 });
  let workbench = openWorkbench();
  teardown.push(async () => {
    workbench.close(); client.close();
    await writes.invalidate(); writes.close();
    await host.close();
    releases.forEach(release => release());
  });

  daemonUp();
  client.start();
  await until(() => client.connected && !!client.presence, 'the Desktop to connect');
  workbench.reconcile();
  const rows = () => workbench.snapshot.workspaces.filter(row => row.workerId);
  await until(() => rows().length === count, 'the worktrees to be listed');
  for (const row of rows()) await workbench.call('activate', { workspaceId: row.id });
  await until(() => rows().every(row => row.canSend || row.canQueue), 'the worktrees to accept messages');
  const mainRow = () => workbench.snapshot.workspaces.find(row => !row.workerId)!;
  if (options.main) {
    await until(() => !!mainRow(), 'Main to be listed');
    await workbench.call('activate', { workspaceId: mainRow().id });
    await until(() => mainRow().canSend || mainRow().canQueue === true, 'Main to accept messages');
  }

  /** Desktop takes control, offers, and the daemon's poll claims the offer. */
  const enrol = async () => {
    input(desktopSocket);
    await writes.update(registration);
    // A second answered poll means the first one has been judged.
    const seen = served;
    await until(() => served >= seen + 2, 'the daemon to claim the offer');
  };
  /** Desktop takes control and renews its Wi-Fi lease until it may send to every worktree. */
  const enrolWifi = async () => {
    input(desktopSocket);
    const covered = () => workers.every(workerId => lan!.reads.writes?.covers({ repoId, workerId }));
    const end = performance.now() + 10_000;
    do {
      await pause(60);
      await lan!.reads.tick();
      assert.ok(performance.now() < end, 'Timed out waiting for the Wi-Fi lease');
    } while (!covered());
    await lan!.reads.tick();
  };
  if (!wifi || wifi.sameMac) await enrol();
  else if ((wifi.writes ?? true) && !wifi.refused) await enrolWifi();

  const rowFor = (workerId: string) => rows().find(row => row.workerId === workerId)!;
  return {
    root, workers, get client() { return client; }, logs, workspaces, machine, offered, mainRow, mainRevision,
    sendMain: (text = 'Fixture message') => workbench.call('send', { workspaceId: mainRow().id, text }),
    /** Main is cleared on the computer, which moves its conversation on. */
    clearMain: () => workspaces.command({ action: 'clear-history', repoId, checkout: true, revision: mainRevision() } as never, randomUUID()),
    keptPath, sealed, lanes, admission, starts, relayed, relayReceipts, hooks, calls, errors, acceptedAt, ids,
    door, queue, published, now, requests, controls, inFlight, steered,
    outputReads: () => outputReads,
    /** One saved frame, also put on the relay when the computer is connected to it. */
    emit: (id: string, event: Record<string, unknown>) => {
      const frame = logs.append(id, { requestId: id, ...event });
      if (daemonOnline) toDesktop(frame as Frame);
    },
    rowFor, enrol, enrolWifi, lan, daemonUp, daemonDown, desktopUp, desktopDown, installed, repoId, registration,
    get host() { return host; },
    get workbench() { return workbench; },
    get writes() { return writes; },
    /** A new Desktop process: what it saved survives, the rest doesn't. `between` runs while it is closed. */
    async restartDesktop(between?: () => void) {
      workbench.close();
      await writes.close();
      client.close();
      socket = undefined;
      between?.();
      client = openClient();
      client.subscribe(() => {});
      writes = openWrites();
      workbench = openWorkbench();
      client.start();
      void writes.update();
      workbench.reconcile();
    },
    /** Closed Desktop only: another account, or this Mac paired again. */
    signInAsAnother: () => { signedInAs = { ...account, id: otherAccount }; },
    pairAgain: () => { pairingProof = 'ef'.repeat(32); },
    /** The same Desktop signed in to someone else, or back again. */
    async switchAccount(other: boolean) {
      signedInAs = other ? { ...account, id: otherAccount } : account;
      void writes.update(registration);
      workbench.reconcile();
    },
    /** The computer's socket reopens but has not registered, so the relay has yet to name anyone. */
    daemonOpened: () => controller.opened(),
    daemonLost: () => controller.disconnect(),
    /** The whole relay goes: both sockets close. */
    relayDown: async () => {
      daemonDown(); desktopDown();
      await until(() => !client.connected, 'Desktop to notice the drop');
    },
    relayUp: async () => {
      desktopUp(); daemonUp();
      client.resume();
      await until(() => client.connected && !!client.presence?.daemonConnected, 'Desktop to reconnect');
    },
    takeControlOnPhone: () => { joinClient(phoneSocket, phone); input(phoneSocket); },
    takeControlOnDesktop: () => input(desktopSocket),
    /** The computer reconnected and has not yet heard who holds control. */
    forgetHolder: () => controller.connected(randomUUID()),
    async restartHost(next = installed) {
      await host.close();
      host = await startHost(next);
    },
    desktopLost,
    signOut: async () => { signedIn = false; await writes.invalidate(); },
    advance: (ms: number) => { offset += ms; booted += ms; },
    /** Only the wall clock moves. */
    setClock: (ms: number) => { offset += ms; },
    send: (workerId: string, text = 'Fixture message') => workbench.call('send', { workspaceId: rowFor(workerId).id, text }),
    /** Messages Desktop still holds for this worktree. */
    saved: async () => outbox.list(JSON.stringify([account.id, computerId])),
    accepted: (id: string) => logs.read(id).frames.filter(frame => frame.type === 'accepted').length,
  };
}
