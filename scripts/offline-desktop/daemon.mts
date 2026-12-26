import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { configView, type DaemonConfig } from '../../apps/daemon/src/config.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { ScopedComputerReads, type OfflineReadSession } from '../../apps/daemon/src/scopedReads.js';
import { HOST_READ_CONTROL_MS, SAME_HOST_OFFLINE_READ_MS } from '../../packages/shared/src/hostReadControl.js';
import { HostReadGrants } from '../../apps/daemon/src/hostReads/grants.js';
import { HOSTED_API_URL } from '../../packages/shared/src/constants.js';
import { startHostReadIpc } from '../../apps/daemon/src/hostReads/ipc.js';
import { RelayHostReadEnrollment, hostReadLocalBinding } from '../../apps/daemon/src/hostReads/relayEnrollment.js';
import { createHostReadControl } from '../../apps/api/src/room/hostReadControl.js';
import { computerRuntime } from '../../apps/daemon/src/room/computer.js';
import { TurnLogStore } from '../../apps/daemon/src/turnLog.js';
import { account, computerId, devices, firstAddress, secondAddress, leaseMs, repoId, type Identity, type Request } from './fixture.js';
import { attempted } from './no-network.mjs';

const root = process.argv[2]!;
assert.ok(process.send && root);
assert.equal(dirname(resolve(root)), resolve(process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!));
const seed = JSON.parse(readFileSync(join(root, 'seed.json'), 'utf8')) as {
  generation: number; revision?: string; grants: Record<string, string>; wallClock?: boolean;
};
const revision = seed.revision ?? String(seed.generation);
const repo = { id: repoId, path: join(root, 'repo') };
mkdirSync(join(repo.path, '.git'), { recursive: true });
const config: DaemonConfig = {
  apiKey: 'synthetic-daemon-secret', oauthToken: 'synthetic-oauth-secret', apiUrl: 'https://offline.invalid',
  machineName: 'Daemon fixture ' + seed.generation, briefingTime: '08:00', chatModel: 'sonnet',
  chatEffort: 'low', codeModel: 'sonnet', codeEffort: 'low', delivery: 'stdout',
  vaultPath: root, shellCwd: root, reflect: false, chatPort: 0, weeklyReview: false,
  weeklyReviewDay: 0, weeklyReviewTime: '18:00', repos: [repo], repoRoots: [], allowInPlace: true,
  agentMode: 'off', capabilities: { tasks: false, memory: false, connected: false, automations: false },
};
const logs = new TurnLogStore({ dir: join(root, 'turns') });
const registry = new WorkspaceRegistry(logs.runtime, () => config.repos, join(root, 'worktrees'));
const historyScope = { action: 'history', checkout: true, repoId } as const;
const initial = await registry.command(historyScope);
const conversation = initial.checkout!.conversationId;
// Seed data through the real store. No provider is invoked and no Code request travels over the fixture transport.
logs.runtime.set('checkout-conversations', conversation, { revision });
const turnId = '01900000-0000-7000-8000-000000000001';
logs.runtime.accept({ id: turnId, kind: 'code', senderKind: 'human', mode: 'in-place',
  repoId, prompt: 'Synthetic prompt', stream: true });
logs.runtime.append(turnId, { type: 'done', text: 'Saved reply ' + seed.generation });
// A separate read-only SQLite connection detects any commit by the daemon's writer.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const audit = new DatabaseSync(join(root, 'turns', 'runtime.sqlite'), { readOnly: true });
const dataVersion = audit.prepare('PRAGMA data_version');
const runtime = computerRuntime({ config, workspaces: registry } as Parameters<typeof computerRuntime>[0]);
const grants = new Map(Object.values(devices).map(deviceId => [deviceId, seed.grants[deviceId]]));
// Grants and leases use a fixed clock. A wall-clock fixture starts it at the real time, so a
// Desktop that checks expiry against Date.now() sees the same leases as installed use.
const epoch = seed.wallClock ? Date.now() : 0;
let address = firstAddress, now = epoch, revoked = false, settingsOnly = false, incompatible = false;
let held: Promise<void> | undefined, release: (() => void) | undefined;
let historyOnly = false;
let settingsReads = 0, historyReads = 0, denied = 0;
const reads = new ScopedComputerReads({
  authority: () => ({ computerId, accountId: account.id, protocol: runtime.protocol }), now: () => now,
  async config() { settingsReads++; const result = configView(config); if (!historyOnly) await held; return result; },
  async history(scope) { historyReads++; const result = await registry.readScopedHistory(scope); await held; return result; },
});
// The same-Mac reader covers whatever the registry currently shows. The one above stands for paired LAN.
const sameHostReads = new ScopedComputerReads({
  authority: () => ({ computerId, accountId: account.id, protocol: runtime.protocol }), now: () => now,
  maxLeaseMs: SAME_HOST_OFFLINE_READ_MS,
  async config() { settingsReads++; const result = configView(config); if (!historyOnly) await held; return result; },
  async history(scope) { historyReads++; const result = await registry.readScopedHistory(scope); await held; return result; },
  conversations: {
    list: () => registry.offlineConversations(config.allowInPlace),
    find: target => registry.offlineConversation(target, config.allowInPlace),
  },
});
let hostGrants: HostReadGrants | undefined;
let hostEnrollment: RelayHostReadEnrollment | undefined;
let offerHostRead: ((headers: Record<string, string>, body: string) => Promise<number>) | undefined;
let hostIpc: Awaited<ReturnType<typeof startHostReadIpc>> | undefined;
function authorize(target: string, identity: Identity) {
  if (target !== address) throw Error('Fixture address unavailable');
  if (identity.accountId !== account.id || identity.computerId !== computerId ||
      !grants.has(identity.deviceId) || grants.get(identity.deviceId) !== identity.grant || revoked || now - epoch >= leaseMs)
    throw Error('Fixture authorization denied');
  if (incompatible || identity.protocol !== runtime.protocol) throw Error('Fixture compatibility denied');
}
function session(target: string, identity: Identity): OfflineReadSession | undefined {
  try { authorize(target, identity); } catch { return; }
  const peer = { accountId: account.id, computerId, deviceId: identity.deviceId, protocol: runtime.protocol };
  return { peer, compatible: true, lease: { ...peer, id: identity.grant, issuedAt: 0, expiresAt: leaseMs,
    settings: true, ...(settingsOnly ? {} : { history: { repoId, revision: String(seed.generation) } }) } };
}
async function handle(request: Request): Promise<unknown> {
  if (request.kind === 'bootstrap') return { runtime };
  if (request.kind === 'shutdown') { await hostIpc?.close(); audit.close(); logs.runtime.close(); return true; }
  if (request.kind === 'host-read-start') {
    assert.ok(!hostIpc && /^\/private\/tmp\/lucidity-host-read\.[^/]+$/.test(request.grantRoot));
    const peer = { accountId: account.id, deviceId: devices.host, computerId, protocol: runtime.protocol };
    const apiKey = 'luc_pc_' + 'ab'.repeat(32);
    const installation = { apiUrl: HOSTED_API_URL, apiKey, computerId, protocol: runtime.protocol, version: '0.18.0' };
    const local = () => incompatible ? undefined : hostReadLocalBinding(installation);
    const hostBinding = hostReadLocalBinding(installation);
    assert.ok(hostBinding);
    const desktopProof = 'bc'.repeat(32), hostProof = 'cd'.repeat(32);
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    const binding = { ...peer, ...hostBinding, desktop: '1'.repeat(64),
      desktopProof: hash(desktopProof), hostProof: hash(hostProof), pairedAt: new Date(0).toISOString() };
    // This relay is rebuilt with every fixture daemon, but stands for an API that has long been running.
    let running = false;
    const relay = createHostReadControl({
      enabled: () => true,
      desktop: async (c, release) => release === 'fixture-release' && c.req.header('authorization') === 'fixture-desktop' ? binding : undefined,
      host: async c => c.req.header('authorization') === `Bearer ${apiKey}`
        ? { accountId: peer.accountId, principal: binding.host } : undefined,
      current: async () => !revoked && !incompatible,
      now: () => running ? now : now - HOST_READ_CONTROL_MS,
    });
    running = true;
    offerHostRead = async (headers, body) => (await relay.request('/', { method: 'POST', headers, body })).status;
    hostGrants = await HostReadGrants.open({ root: request.grantRoot, now: () => now, currentBinding: () => undefined, local });
    hostEnrollment = new RelayHostReadEnrollment({ grants: hostGrants, installation: () => installation,
      scope: () => ({ settings: true, conversations: true }),
      // The test injects the authenticated transport at the fetch boundary.
      fetch: (_url, init) => Promise.resolve(relay.request('/', init)),
    });
    hostIpc = await startHostReadIpc(hostGrants, sameHostReads);
    return { socketPath: hostIpc.socketPath, runtime };
  }
  if (request.kind === 'host-read-offer') {
    assert.ok(offerHostRead);
    return offerHostRead(request.headers, request.body);
  }
  if (request.kind === 'host-read-poll') {
    assert.ok(hostEnrollment);
    return hostEnrollment.refresh(new AbortController().signal);
  }
  if (request.kind === 'host-read-revoke') {
    revoked = true;
    assert.ok(hostEnrollment);
    assert.equal(await hostEnrollment.refresh(new AbortController().signal), 'denied');
    return true;
  }
  if (request.kind === 'clock') { now = epoch + request.at; return true; }
  if (request.kind === 'state') return {
    address, settingsReads, historyReads, denied, dataVersion: dataVersion.get().data_version, networkAttempts: [...attempted],
    opened: !!logs.runtime.get('opened-checkouts', conversation),
    revision: logs.runtime.get<{ revision: string }>('checkout-conversations', conversation)?.revision,
    commandIds: logs.runtime.commands(conversation).map(row => row.request.id),
    turn: logs.read(turnId),
  };
  if (request.kind === 'change') {
    switch (request.change) {
      case 'address': address = address === firstAddress ? secondAddress : firstAddress; break;
      case 'revoke': revoked = true; break;
      case 'expire': now = epoch + leaseMs; break;
      case 'settings-only': settingsOnly = true; break;
      case 'incompatible': incompatible = true; break;
      case 'hold':
      case 'hold-history':
        historyOnly = request.change === 'hold-history';
        held = new Promise<void>(done => { release = done; });
        break;
      case 'release': release?.(); held = undefined; historyOnly = false; break;
      case 'reset': now = epoch; revoked = settingsOnly = incompatible = false; break;
    }
    return true;
  }
  try {
    authorize(request.address, request.identity);
    if (request.kind === 'dial') return {
      type: 'presence', daemonConnected: true, readOnly: true, runtime,
      computer: { id: computerId, name: 'Synthetic authority', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
    };
    return await reads.read(request.input, () => session(request.address, request.identity));
  } catch (error) { denied++; throw error; }
}
// Exit with the test process. A watchdog kill otherwise left this daemon serving its socket and
// holding the runner's output open, so the timed-out run never finished.
process.once('disconnect', () => process.exit());
process.on('message', async (message: { id: number; request: Request }) => {
  try {
    const result = await handle(message.request);
    process.send!({ id: message.id, result }, () => {
      if (message.request.kind === 'shutdown') process.disconnect?.();
    });
  } catch (error) {
    process.send!({ id: message.id, error: error instanceof Error ? error.message : 'Fixture error' });
  }
});
