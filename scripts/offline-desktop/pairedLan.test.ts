import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { configView, type DaemonConfig } from '../../apps/daemon/src/config.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { startPairedLanReads, type VerifiedPairedLanGrant } from '../../apps/daemon/src/pairedLanReadLifecycle.js';
import { pairedLanTestCertificates } from '../../apps/daemon/src/pairedLanReadTestCertificates.js';
import { RuntimeStore } from '../../apps/daemon/src/runtimeStore.js';
import { startDesktopPairedLanReads } from '../../apps/desktop/src/pairedLanReadRoute.js';
import { CodeReadRoutes, type CodeReadRequest } from '../../packages/shared/src/codeReadRoutes.js';

const peer = { accountId: 'fixture-account', deviceId: 'fixture-desktop', computerId: 'fixture-computer', protocol: 1 };
const repoId = 'fixture/main';
const hostname = 'fixture.local';
const configRead = { kind: 'getConfig', id: '01900000-0000-7000-8000-000000000099' } as const;
const historyRead = { kind: 'workspaces', id: configRead.id,
  command: { action: 'history', checkout: true, repoId, revision: '1' } } as const;

test('Desktop supervises cold paired LAN reads across 20 local discovery changes', { timeout: 30_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-lan-read-'));
  const repo = { id: repoId, path: join(root, 'repo') };
  mkdirSync(join(repo.path, '.git'), { recursive: true });
  const database = join(root, 'history.sqlite');
  const store = new RuntimeStore(database);
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const audit = new DatabaseSync(database, { readOnly: true });
  t.after(() => { audit.close(); store.close(); rmSync(root, { recursive: true, force: true }); });

  const config: DaemonConfig = {
    apiKey: 'synthetic-lan-secret', oauthToken: 'synthetic-oauth-secret', apiUrl: 'https://fixture.invalid',
    machineName: 'Paired fixture', briefingTime: '08:00', chatModel: 'sonnet', chatEffort: 'low',
    codeModel: 'sonnet', codeEffort: 'low', delivery: 'stdout', vaultPath: root, shellCwd: root,
    reflect: false, chatPort: 0, weeklyReview: false, weeklyReviewDay: 0, weeklyReviewTime: '18:00',
    repos: [repo], repoRoots: [], allowInPlace: true, agentMode: 'off',
    capabilities: { tasks: false, memory: false, connected: false, automations: false },
  };
  const registry = new WorkspaceRegistry(store, () => config.repos, join(root, 'worktrees'));
  const seed = await registry.readScopedHistory({ repoId });
  store.set('checkout-conversations', seed.checkout!.conversationId, { revision: '1' });
  const runId = '01900000-0000-7000-8000-000000000001';
  store.accept({ id: runId, kind: 'code', senderKind: 'human', repoId, mode: 'in-place', prompt: 'Synthetic prompt' });
  store.append(runId, { type: 'done', text: 'Saved LAN reply' });
  const dataVersion = () => audit.prepare('PRAGMA data_version').get().data_version;
  const baseline = dataVersion();
  const certs = pairedLanTestCertificates(t, hostname);
  const issuedAt = Date.now(), expiresAt = issuedAt + 120_000;
  const initial: VerifiedPairedLanGrant = { fingerprint256: certs.client.fingerprint, peer, daemonRelease: 'fixture-daemon',
    lease: { ...peer, id: 'fixture-grant', issuedAt, expiresAt, settings: true, history: { repoId, revision: '1' } } };
  let grant: VerifiedPairedLanGrant | undefined = initial;
  let historyGate: { entered(): void; pending: Promise<void> } | undefined;
  const host = new AbortController();
  const started = performance.now();
  const daemon = await startPairedLanReads({ enabled: true, address: '127.0.0.1', port: 0, signal: host.signal,
    identity: { ...certs.server, clientCa: certs.ca },
    authority: { runtime: () => ({ ...peer, release: initial.daemonRelease }),
      grant: fingerprint => grant?.fingerprint256 === fingerprint ? grant : undefined },
    sources: {
      config: () => configView(config),
      async history(scope) {
        historyGate?.entered();
        await historyGate?.pending;
        return registry.readScopedHistory(scope);
      },
    },
  });
  assert.ok(daemon);
  t.after(daemon.close);
  t.diagnostic(`Daemon listener ready in ${(performance.now() - started).toFixed(2)} ms`);
  let external = 0;
  const connect = Socket.prototype.connect;
  t.mock.method(Socket.prototype, 'connect', function (this: Socket, ...args: unknown[]) {
    const address = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host?: string; port?: number } | undefined;
    if (address?.host && /^127\.0\.0\.\d{1,3}$/.test(address.host) && address.port === daemon.port)
      return Reflect.apply(connect, this, args);
    external++;
    throw Error('Fixture blocks non-loopback connections.');
  });
  t.mock.method(globalThis, 'fetch', async () => { external++; throw Error('Fixture blocks hosted fetch.'); });
  const routes = new CodeReadRoutes();
  routes.bind(peer);
  let relayReady = false, relayReads = 0, resolutions = 0;
  let addresses = ['127.0.0.1'];
  let active = true;
  const desktop = new AbortController();
  const enrollment = { scope: peer, leaseId: initial.lease.id, expiresAt,
    transport: { hostname, port: daemon.port, serverCa: certs.ca, serverFingerprint256: certs.server.fingerprint,
      clientCert: certs.client.cert, clientKey: certs.client.key },
  };
  const options = {
    enabled: true, enrollment, routes, current: () => active, signal: desktop.signal,
    resolveLocal: async (name: string) => { assert.equal(name, hostname); resolutions++; return addresses; },
    route: (request: CodeReadRequest, signal: AbortSignal) => routes.read(request, {
      pair: () => relayReady ? peer : undefined,
      async read(input) {
        relayReads++;
        if (input.kind === 'workspaces') return { state: 'ready', value: {
          kind: 'workspaces', requestId: input.id, snapshot: await registry.readScopedHistory({ repoId }),
        } };
        return { state: 'ready', value: { kind: 'config', requestId: input.id, config: configView(config) } };
      },
    }, signal),
  } satisfies Parameters<typeof startDesktopPairedLanReads>[0];
  assert.equal(startDesktopPairedLanReads({ ...options, enabled: undefined }), undefined);
  assert.equal(startDesktopPairedLanReads({ ...options, enrollment: undefined }), undefined);
  const panel = startDesktopPairedLanReads(options)!;
  t.after(panel.close);
  const cold = performance.now();
  const [settings, history] = await Promise.all([panel.read(configRead, desktop.signal), panel.read(historyRead, desktop.signal)]);
  assert.equal(settings.state, 'ready');
  assert.equal(settings.value.kind, 'config');
  assert.equal(settings.value.config.machineName, 'Paired fixture');
  assert.doesNotMatch(JSON.stringify(settings), /synthetic-(?:lan|oauth)-secret/);
  assert.equal(history.state, 'ready');
  assert.equal(history.value.kind, 'workspaces');
  assert.equal(history.value.snapshot.checkout?.revision, '1');
  assert.match(JSON.stringify(history), /Saved LAN reply/);
  assert.equal(resolutions, 3, 'two cold reads share one probe');
  t.diagnostic(`Fresh Desktop adapter to Settings and history in ${(performance.now() - cold).toFixed(2)} ms`);

  const samples: number[] = [];
  for (let n = 0; n < 20; n++) {
    // Each local answer changes. Only the one actual listener stays on loopback.
    addresses = [`127.0.0.${n + 2}`, '127.0.0.1'];
    const begin = performance.now();
    assert.deepEqual(await panel.read(historyRead, desktop.signal), history);
    samples.push(performance.now() - begin);
  }
  samples.sort((a, b) => a - b);
  t.diagnostic(`20 discovery changes, stale address first: p50 ${samples[9]!.toFixed(2)} ms, p95 ${samples[18]!.toFixed(2)} ms`);
  assert.equal(resolutions, 23);
  assert.equal(relayReads, 0);
  assert.equal(dataVersion(), baseline, 'history and Settings never write to the daemon ledger');

  addresses = [];
  assert.deepEqual(await panel.read(configRead, desktop.signal), { state: 'unavailable' });
  relayReady = true;
  assert.equal((await panel.read(configRead, desktop.signal)).state, 'ready');
  assert.equal(relayReads, 1);
  assert.equal((await panel.read({ ...historyRead, command: { ...historyRead.command, revision: '2' } }, desktop.signal)).state,
    'denied', 'relay fallback must match the requested revision as well as the request ID');
  assert.equal(relayReads, 2);
  addresses = ['127.0.0.1'];
  assert.equal((await panel.read({ ...historyRead, command: { ...historyRead.command, revision: '2' } }, desktop.signal)).state, 'denied');

  for (const revoke of [false, true]) {
    let entered!: () => void, release!: () => void;
    const reading = new Promise<void>(resolve => { entered = resolve; });
    historyGate = { entered, pending: new Promise<void>(resolve => { release = resolve; }) };
    const controller = new AbortController();
    const pending = panel.read(historyRead, controller.signal);
    try {
      await Promise.race([reading, pending.then(() => assert.fail('History reached no daemon reader'))]);
      if (revoke) {
        grant = undefined;
        release();
        assert.equal((await pending).state, 'denied');
      } else {
        const cancelled = Error('Reader changed scope');
        controller.abort(cancelled);
        await assert.rejects(pending, error => error === cancelled);
        assert.equal((await panel.read(configRead, desktop.signal)).state, 'ready');
      }
    } finally { release(); historyGate = undefined; }
  }

  await panel.close();
  const rotated = { ...initial, fingerprint256: certs.unknownClient.fingerprint,
    lease: { ...initial.lease, id: 'replacement-grant' } };
  grant = rotated;
  const replacement = { ...enrollment, leaseId: rotated.lease.id, transport: { ...enrollment.transport,
    clientCert: certs.unknownClient.cert, clientKey: certs.unknownClient.key } };
  const wrong = startDesktopPairedLanReads({ ...options, enrollment: { ...replacement, leaseId: initial.lease.id } })!;
  t.after(wrong.close);
  assert.equal((await wrong.read(configRead, desktop.signal)).state, 'denied');
  await wrong.close();
  const next = startDesktopPairedLanReads({ ...options, enrollment: replacement })!;
  t.after(next.close);
  assert.equal((await next.read(configRead, desktop.signal)).state, 'ready');
  const expired = startDesktopPairedLanReads({
    ...options, enrollment: { ...replacement, expiresAt: Date.now() - 1 },
  })!;
  t.after(expired.close);
  const beforeExpiryCheck = resolutions;
  assert.equal((await expired.read(configRead, desktop.signal)).state, 'denied');
  assert.equal(resolutions, beforeExpiryCheck);
  active = false;
  assert.equal((await next.read(configRead, desktop.signal)).state, 'denied');
  active = true;
  assert.equal((await next.read(configRead, desktop.signal)).state, 'denied');
  assert.equal(relayReads, 2, 'only the isolated-network cases select relay');
  assert.equal(external, 0);
});
