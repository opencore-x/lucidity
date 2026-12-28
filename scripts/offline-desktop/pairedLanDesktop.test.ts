import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign, X509Certificate, type KeyPairKeyObjectResult } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createPairedLanEnrollmentControl } from '../../apps/api/src/routes/pairedLanEnrollmentControl.js';
import { pairedLanIssuer } from '../../apps/daemon/src/pairedLan/certificates.js';
import { pairedLanEnrollment } from '../../apps/daemon/src/pairedLan/enrollment.js';
import { openLanIdentity } from '../../apps/daemon/src/pairedLan/identity.js';
import { PairedLanLeaseStore } from '../../apps/daemon/src/pairedLan/leaseStore.js';
import { desktopPairedLan, pairedLanHelperPath } from '../../apps/desktop/src/pairedLanDesktop.js';
import type { pairedLanHelper } from '../../apps/desktop/src/pairedLanHelper.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import type { LanEnrollment } from '@lucidity/shared/paired-lan-enrollment';
import { PAIRED_LAN_READ_PATH, PairedLanReadError } from '@lucidity/shared/paired-lan-reads';
import { DaemonConfigViewSchema, type WorkspaceSnapshot } from '../../packages/shared/src/index.js';

const apiUrl = 'https://api.lucidity.build';
const release = 'client-release';
const peer = { accountId: 'fixture-account', deviceId: 'desktop', computerId: 'fixture-computer', protocol: 1 };
const hostCredential = { credential: 'synthetic-host', installationProof: 'a'.repeat(64) };
const clientCredential = { credential: 'synthetic-client', installationProof: 'b'.repeat(64) };
const config = DaemonConfigViewSchema.parse({
  machineName: 'Fixture computer', briefingTime: '08:00', delivery: 'stdout', weeklyReview: false,
  chatModel: 'sonnet', chatEffort: 'low', codeModel: 'sonnet', codeEffort: 'low', timezone: null,
  weeklyReviewDay: 0, weeklyReviewTime: '18:00', reflect: false, allowInPlace: false,
  apiUrl: 'https://offline.invalid', chatPort: 0, shellCwd: '/fixture', vaultPath: '/fixture',
  notesPath: null, workspaceRoot: null, repos: [], repoRoots: [], hasOauthToken: false, agentMode: 'off',
  capabilities: { tasks: false, memory: false, connected: false, automations: false },
});

/** The Swift helper's contract with a software key, so no keychain or Secure Enclave is involved. */
function softwareHelper() {
  const keys = new Map<string, KeyPairKeyObjectResult>();
  const installed = new Map<string, string>();
  const network = { reachable: true, delayMs: 0, posts: 0 };
  let selected: { handle: string; enrollment: LanEnrollment } | undefined;
  let closed = false;
  const pem = (der: string) => new X509Certificate(Buffer.from(der, 'base64')).toString();
  const helper: ReturnType<typeof pairedLanHelper> = {
    native: {
      async prepare() {
        const handle = randomUUID(), pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
        keys.set(handle, pair);
        return { handle, publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
      },
      sign: async (_revision, handle, message) =>
        sign('sha256', Buffer.from(message), keys.get(handle)!.privateKey).toString('base64'),
      async installIdentity(_revision, handle, enrollment) {
        installed.set(handle, enrollment.client);
        return keys.has(handle);
      },
      matchesIdentity: async (handle, enrollment) => keys.has(handle) && installed.get(handle) === enrollment.client,
      async discard(_revision, handle) {
        keys.delete(handle);
        installed.delete(handle);
        if (selected?.handle === handle) selected = undefined;
      },
    },
    async apply(handle, enrollment) {
      selected = { handle, enrollment };
      return true;
    },
    async withdraw() { selected = undefined; },
    transport: () => ({
      resolveLocal: async () => ['127.0.0.1'],
      async post({ hostname, port, address }, body, signal) {
        network.posts++;
        if (network.delayMs) await delay(network.delayMs, undefined, { signal });
        if (!network.reachable) throw new PairedLanReadError('unreachable');
        const current = selected;
        if (!current) throw new PairedLanReadError('denied');
        const { enrollment, handle } = current;
        return new Promise((resolve, reject) => {
          const sent = request({
            host: address, port, servername: hostname, path: PAIRED_LAN_READ_PATH, method: 'POST', agent: false, signal,
            ca: pem(enrollment.anchor), cert: pem(enrollment.client),
            key: keys.get(handle)!.privateKey.export({ type: 'pkcs8', format: 'pem' }),
            headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
          }, response => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('end', () => resolve({ status: response.statusCode!, body: Buffer.concat(chunks).toString() }));
          });
          sent.on('error', cause => reject(new PairedLanReadError('denied', { cause })));
          sent.end(body);
        });
      },
    }),
    close() { closed = true; keys.clear(); selected = undefined; },
  };
  return { helper, network, keys, selected: () => selected, closed: () => closed };
}

test('the helper is only configured when the Desktop switch is on, on a Mac', () => {
  assert.equal(pairedLanHelperPath({}, 'darwin', '/resources'), undefined);
  assert.equal(pairedLanHelperPath({ LUCIDITY_DESKTOP_PAIRED_LAN: '0' }, 'darwin', '/resources'), undefined);
  assert.equal(pairedLanHelperPath({ LUCIDITY_DESKTOP_PAIRED_LAN: '1' }, 'win32', '/resources'), undefined);
  assert.equal(pairedLanHelperPath({ LUCIDITY_DESKTOP_PAIRED_LAN: '1' }, 'darwin', '/resources'),
    join('/resources', 'lucidity-lan-helper'));
});

const macOnly = { skip: process.platform !== 'darwin' && 'the agent fixture needs macOS', timeout: 90_000 };

/** The hosted control, the Mac's enrollment and listener on loopback, and this Desktop's reader. */
async function pairedMac(t: TestContext, options: Partial<Pick<Parameters<typeof pairedLanEnrollment>[0], 'conversations'>> = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'luci-lan-desktop-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const identity = await openLanIdentity(root, 'c'.repeat(64));
  const generation = 'a'.repeat(64);
  const deviceRecord = randomUUID(), hostRecord = randomUUID();
  let controlOnline = true;
  const app = createPairedLanEnrollmentControl({
    enabled: () => true,
    async authenticate(c, role) {
      const auth = c.req.header('Authorization');
      if (role === 'client' && auth === 'Bearer ' + clientCredential.credential) return { accountId: peer.accountId, deviceRecord };
      if (role === 'host' && auth === 'Bearer ' + hostCredential.credential)
        return { accountId: peer.accountId, deviceRecord: hostRecord, generation, computerId: peer.computerId };
    },
    async pairing() {
      return { generation, host: hostRecord, computerId: peer.computerId, deviceId: peer.deviceId, clientRelease: release };
    },
    compatibility: () => ({ protocol: peer.protocol, daemonRelease: 'daemon-release' }),
  });
  const fetcher: typeof fetch = async (input, init) => {
    if (!controlOnline) throw Error('Fixture control outage');
    const url = new URL(String(input));
    return app.request(url.pathname.replace('/api/paired-lan-enrollment', '') + url.search || '/', init);
  };
  const controller = new AbortController();
  t.after(() => controller.abort());
  const runtime = { ...peer, daemonRelease: 'daemon-release', generation, revision: 'initial',
    endpoint: { port: identity.port, hostname: identity.hostname }, serverCertificate: identity.serverCertificate };
  const host = pairedLanEnrollment({
    enabled: true, current: () => runtime, identity: () => hostCredential, signal: controller.signal, apiUrl, fetch: fetcher,
    store: await PairedLanLeaseStore.open(root), issue: pairedLanIssuer(identity.issuer),
    authorize: () => Date.now() + 12 * 60_000, ...options,
  });
  const listener = await host.startReads({
    enabled: true, address: '127.0.0.1', port: 0, identity: identity.tls,
    sources: {
      config: () => config,
      history: async ({ repoId }) => ({ workers: [], checkout: { repoId, revision: '1', conversationId: 'from-mac' } }),
    },
  });
  assert.ok(listener);
  t.after(listener.close);
  runtime.endpoint.port = listener.port;
  const hostTimer = setInterval(() => void host.refresh()?.catch(() => {}), 100);
  t.after(() => clearInterval(hostTimer));

  const view: ConnectionView = {
    auth: 'signed-in', account: { id: peer.accountId } as ConnectionView['account'], connected: true, workReady: true,
    device: { id: peer.deviceId, name: 'Fixture MacBook', kind: 'desktop' }, localComputerId: 'this-mac',
    presence: {
      type: 'presence', daemonConnected: true, readOnly: false,
      computer: { id: peer.computerId, name: 'Fixture computer', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
      runtime: { protocol: 1, appVersion: 'daemon-release', managedUpdates: 1 } as NonNullable<ConnectionView['presence']>['runtime'],
    },
  };
  let current = view;
  const fake = softwareHelper();
  const reads = desktopPairedLan({
    apiUrl, release, directory: root, helper: fake.helper, fetch: fetcher,
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value),
      decrypt: async value => value.toString('utf8') },
    view: () => current, credential: () => clientCredential.credential,
    installationProof: () => clientCredential.installationProof,
  });
  t.after(reads.close);

  return { root, fetcher, view, fake, reads, controller,
    /** The relay and the control plane go away. The lease and the key in the helper remain. */
    loseRelay() { controlOnline = false; current = { ...view, connected: false, presence: null }; },
    signOut() { current = { ...view, auth: 'signed-out', account: undefined }; } };
}

test('Desktop enrolls with its paired Mac, reads over Wi-Fi and leaves the rest to the relay', macOnly, async t => {
  const { root, fetcher, view, fake, reads, controller, loseRelay, signOut } = await pairedMac(t);

  // A locked Mac, or one without a Secure Enclave: no key, no error, and no retry on every read.
  const keyless = softwareHelper();
  let attempts = 0;
  keyless.helper.native.prepare = async () => { attempts++; throw new PairedLanReadError('failed'); };
  const directory = await mkdtemp(join(root, 'keyless-'));
  const without = desktopPairedLan({
    apiUrl, release, directory, helper: keyless.helper, fetch: fetcher,
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value),
      decrypt: async value => value.toString('utf8') },
    view: () => view, credential: () => clientCredential.credential,
    installationProof: () => clientCredential.installationProof,
  });
  t.after(without.close);
  await without.tick();
  await without.tick();
  assert.equal(attempts, 1);
  assert.equal((await without.read({ id: '01900000-0000-7000-8000-000000000005', kind: 'getConfig' },
    AbortSignal.timeout(3000))).status, 'unavailable');
  without.close();

  let relayed = 0;
  const relaySnapshot = { workers: [], checkout: { repoId: 'fixture', revision: '1', conversationId: 'from-relay' } };
  const relay = async () => { relayed++; return relaySnapshot as unknown as WorkspaceSnapshot; };
  const command = { action: 'history' as const, repoId: 'fixture', checkout: true };
  const open = async (extra: object = {}, revision: string | undefined = '1', active = true) =>
    (await reads.history({ ...command, ...extra }, revision, active, relay, controller.signal)).checkout?.conversationId;

  assert.equal(await open({}, undefined, false), 'from-relay', 'Nothing is enrolled before a conversation is viewed');
  assert.equal(fake.keys.size, 0);
  assert.equal(await open(), 'from-relay');
  await reads.tick();
  assert.ok(fake.selected(), 'Viewing a conversation enrolled this device for it');
  const before = relayed;
  assert.equal(await open(), 'from-mac');
  assert.equal(relayed, before);
  assert.equal(await open({ before: 'cursor' }), 'from-relay', 'Older pages stay on the relay');
  assert.equal(await open({ open: true }), 'from-relay', 'Opening Main is recorded by the computer');
  assert.equal(await open({ repoId: 'another' }, '1', false), 'from-relay');
  assert.equal(await open({}, '2', false), 'from-relay', 'A newer revision is not covered');

  fake.network.delayMs = 1500;
  const started = performance.now();
  assert.equal(await open(), 'from-relay');
  assert.ok(performance.now() - started < 1000, 'A slow Mac does not hold up the chat');
  fake.network.delayMs = 0;
  await reads.tick();

  fake.network.reachable = false;
  assert.equal(await open(), 'from-relay');
  const posts = fake.network.posts;
  assert.equal(await open(), 'from-relay');
  assert.equal(fake.network.posts, posts, 'An unreachable Mac is not asked again until it answers a probe');
  fake.network.reachable = true;
  await reads.tick();
  assert.equal(await open(), 'from-mac');

  loseRelay();
  const signal = () => AbortSignal.timeout(3000);
  const history = await reads.read({ id: '01900000-0000-7000-8000-000000000001', kind: 'workspaces',
    command: { action: 'history', repoId: 'fixture', revision: '1', checkout: true } }, signal());
  assert.equal(history.status, 'ready');
  const settings = await reads.read({ id: '01900000-0000-7000-8000-000000000002', kind: 'getConfig' }, signal());
  assert.equal(settings.status === 'ready' && settings.computerId, peer.computerId);
  assert.equal((await reads.read({ id: '01900000-0000-7000-8000-000000000003', kind: 'discoverWorkspaces' }, signal())).status,
    'unavailable');

  signOut();
  reads.withdraw();
  assert.equal((await reads.read({ id: '01900000-0000-7000-8000-000000000004', kind: 'getConfig' }, signal())).status,
    'unavailable');
  assert.equal(fake.selected(), undefined);
  assert.equal(fake.keys.size, 0);
  reads.close();
  assert.ok(fake.closed());
});

test('with a lease for every conversation Desktop opens ones it never enrolled for', macOnly, async t => {
  const found = (repoId: string) => ({ repoId, revision: '1' });
  const { fake, reads, controller, loseRelay } = await pairedMac(t, { conversations: {
    list: () => ['fixture', 'another'].map(repoId => ({ ...found(repoId), label: 'Main' })),
    find: ({ repoId }) => found(repoId),
  } });
  const relay = async () => ({ workers: [], checkout: { repoId: 'x', revision: '1', conversationId: 'from-relay' } }) as
    unknown as WorkspaceSnapshot;
  // The control plane offers this only once it has heard the Mac say it can take it.
  await delay(300);
  const open = async (repoId: string, revision = '1') => (await reads.history({ action: 'history', repoId, checkout: true },
    revision, true, relay, controller.signal)).checkout?.conversationId;
  await open('fixture');
  await reads.tick();
  const lease = fake.selected()!.enrollment.lease;
  assert.deepEqual(lease.read, { settings: true, conversations: true });
  assert.equal(await open('another'), 'from-mac');
  await reads.tick();
  assert.equal(fake.selected()!.enrollment.lease.id, lease.id, 'Another conversation needs no new lease');

  // A conversation that moved on is not a refusal of the lease.
  assert.equal(await open('fixture', 'older'), 'from-relay');
  await reads.tick();
  assert.equal(await open('fixture'), 'from-mac');

  loseRelay();
  const read = await reads.read({ id: '01900000-0000-7000-8000-000000000006', kind: 'workspaces',
    command: { action: 'history', repoId: 'another', revision: '1', checkout: true } }, AbortSignal.timeout(3000));
  assert.equal(read.status, 'ready');
});
