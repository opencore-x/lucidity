import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { DesktopConnection } from '../../apps/desktop/src/connection.js';
import { ComputerSettingsService, type ComputerSettingsState } from '../../apps/desktop/src/computerSettings.js';
import { AccountRoutes } from '../../apps/desktop/src/exclusiveAccount.js';
import { readCodeSnapshot, savedCodeSnapshot } from '../../apps/desktop/src/offlineCode.js';
import type { ConnectionView, Workspace } from '../../apps/desktop/src/protocol.js';
import { CONTROL_UNAVAILABLE_MESSAGE } from '../../apps/desktop/src/errorText.js';
import { desktopCompatibility } from '../../apps/desktop/src/updates.js';
import { settingsFixture } from '../../apps/desktop/renderer/offlineDesktop.fixture.js';
import { WorkspaceSnapshotSchema, type HarnessRequestInput } from '../../packages/shared/src/index.js';
import { daemon, desktopRoute, type Bootstrap } from './transport.js';
import { account, computerId, devices, firstAddress, repoId, secondAddress, type Identity } from './fixture.js';
import { attempted } from './no-network.mjs';
import { offlineDisplay } from './display.js';

const home = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!;
const history: HarnessRequestInput = {
  id: '01900000-0000-7000-8000-000000000099', kind: 'workspaces',
  command: { action: 'history', checkout: true, repoId },
};
const baselineApi = 'https://offline.invalid';

async function until(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await sleep(5);
  }
  assert.fail('Fixture did not become ready');
}
async function pairedDesktop() {
  const directory = await mkdtemp(join(home, 'desktop-'));
  await writeFile(join(directory, 'desktop-device-id'), devices.host);
  await writeFile(join(directory, 'desktop-account.enc'), JSON.stringify({
    apiUrl: baselineApi, id: randomUUID(), code: 'A'.repeat(24), expiresAt: new Date(0).toISOString(),
    secret: 'a'.repeat(64), key: 'luc_pc_' + 'b'.repeat(64), account,
  }), { mode: 0o600 });
  return new DesktopConnection({
    directory, apiUrl: baselineApi, webUrl: baselineApi, name: 'Synthetic desktop',
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async value => value.toString('utf8') },
    openBrowser: async () => assert.fail('Opening a browser would require WAN'), emit: () => {},
  });
}
function distribution(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (percent: number) => +sorted[Math.ceil(sorted.length * percent) - 1]!.toFixed(2);
  return { samples: sorted.length, p50Ms: at(0.5), p95Ms: at(0.95) };
}

test('baseline uses the saved profile, attempts hosted endpoints, and has no current settings or history', async () => {
  const desktop = await pairedDesktop();
  const blockedFetch = globalThis.fetch;
  let releaseProfile!: () => void;
  const held = new Promise<void>(done => { releaseProfile = done; });
  let profilePending = false;
  globalThis.fetch = async (input, options) => {
    if (new URL(String(input)).pathname === '/api/users/me') {
      profilePending = true;
      await held;
    }
    return blockedFetch(input, options);
  };
  try {
    const startup = desktop.start();
    const localStartup = await Promise.race([startup.then(() => true), sleep(1_000, false)]);
    assert.equal(localStartup, true, 'cached profile startup must finish while the hosted refresh is held');
    assert.equal(profilePending, true);
    assert.equal(desktop.view.auth, 'signed-in');
    assert.equal(desktop.view.connected, false);
    await assert.rejects(new ComputerSettingsService(desktop).call('computerSettings'), /offline/);
    await assert.rejects(desktop.client!.request(history), /unavailable/);
    assert.equal(readCodeSnapshot('empty-fixture-cache', { getItem: () => null }), undefined);
    releaseProfile();
    await until(() => [...attempted.keys()].some(kind => kind.includes('/devices')));
    assert.ok(attempted.has('socket') && attempted.has('fetch /api/users/me'));
    console.log('baseline blocked outbound attempts', Object.fromEntries(attempted));
  } finally { releaseProfile(); globalThis.fetch = blockedFetch; desktop.close(); }
});

const checkout: Workspace = {
  id: 'offline-fixture', repoId, name: repoId, shortName: 'Main', path: '', repoPath: '', branch: 'main',
  baseBranch: 'main', baseSha: '', isolated: false, runCommand: '', sessions: {}, queue: [], queuePaused: false,
  status: 'idle', provider: 'claude', permissionMode: 'default', model: 'sonnet', writable: false, canSend: false, canQueue: false, opened: true, messages: [],
};

test('scoped same-host reads and simulated paired address changes reach one live authority', async () => {
  const outboundBefore = [...attempted];
  const cold: number[] = [];
  const reads = { hostSettings: [] as number[], hostHistory: [] as number[], macSettings: [] as number[], macHistory: [] as number[] };
  for (const generation of [1, 2]) {
    const root = await mkdtemp(join(home, 'daemon-'));
    const grants = { [devices.host]: randomUUID(), [devices.macbook]: randomUUID() };
    // The synthetic enrollment is saved before the authority or clients start.
    await writeFile(join(root, 'seed.json'), JSON.stringify({ generation, grants }), { mode: 0o600 });
    const started = performance.now();
    const host = daemon(root);
    const clients: ReturnType<typeof desktopRoute>[] = [];
    let renderer: Awaited<ReturnType<typeof settingsFixture>> | undefined;
    try {
      const { runtime } = await host.call<Bootstrap>({ kind: 'bootstrap' });
      const identity = (deviceId: string): Identity =>
        ({ accountId: account.id, computerId, deviceId, grant: grants[deviceId]!, protocol: runtime.protocol });
      const attach = async (deviceId: string, address = firstAddress) => {
        const route = desktopRoute(host, identity(deviceId), address);
        clients.push(route);
        route.client.start();
        await until(() => !!route.connection.view.presence);
        assert.equal(route.connection.view.presence?.readOnly, true);
        assert.equal(route.connection.view.workReady, true);
        return route;
      };
      const before = await host.call<Record<string, unknown>>({ kind: 'state' });
      const sameHost = await attach(devices.host);
      const settings = (route: typeof sameHost) =>
        new ComputerSettingsService(route.connection).call('computerSettings') as Promise<ComputerSettingsState>;
      const readHistory = async (route: typeof sameHost) => {
        const reply = await route.client.request(history);
        assert.equal(reply.kind, 'workspaces');
        const snapshot = WorkspaceSnapshotSchema.parse(reply.snapshot);
        assert.equal(snapshot.checkout?.revision, String(generation));
        assert.ok(snapshot.runs?.some(run => run.frames.some(frame => frame.text === 'Saved reply ' + generation)));
      };
      const first = await settings(sameHost);
      await readHistory(sameHost);
      cold.push(performance.now() - started);
      assert.equal(first.config.machineName, 'Daemon fixture ' + generation);
      assert.ok(!JSON.stringify(first).includes('synthetic-daemon-secret') && !JSON.stringify(first).includes('synthetic-oauth-secret'));
      assert.equal(first.config.hasOauthToken, true);
      if (generation === 2) {
        const after = await host.call<Record<string, unknown>>({ kind: 'state' });
        for (const key of ['opened', 'revision', 'commandIds', 'turn', 'dataVersion']) assert.deepEqual(after[key], before[key]);
        assert.deepEqual(after.networkAttempts, []);
        continue;
      }
      let settingsRoute = sameHost;
      renderer = await settingsFixture(sameHost.connection.view, () => settings(settingsRoute));
      await renderer.waitForSettings();
      assert.equal(renderer.view.loaded?.server.config.machineName, first.config.machineName);
      console.log('cold child launch to headless Settings loaded and history ready', distribution([performance.now() - started]));

      const sample = async (route: typeof sameHost, times: number[][]) => {
        for (let index = 0; index < 100; index++) {
          let point = performance.now();
          assert.equal((await settings(route)).config.machineName, 'Daemon fixture 1');
          times[0]!.push(performance.now() - point);
          point = performance.now();
          await readHistory(route);
          times[1]!.push(performance.now() - point);
        }
      };
      await sample(sameHost, [reads.hostSettings, reads.hostHistory]);
      const mac = await attach(devices.macbook);
      settingsRoute = mac;
      const action = (overrides: Partial<Identity> = {}, input = history, address = firstAddress) =>
        host.call({ kind: 'read', address, identity: { ...identity(devices.macbook), ...overrides }, input });
      for (const bad of [{ accountId: 'wrong' }, { deviceId: devices.host }, { computerId: 'wrong' }, { grant: '' }])
        await assert.rejects(action(bad), /authorization denied/);
      for (const change of ['revoke', 'expire', 'incompatible'] as const) {
        const allowedBefore = await host.call<{ historyReads: number }>({ kind: 'state' });
        await host.call({ kind: 'change', change });
        await assert.rejects(action(), /denied/);
        assert.equal((await host.call<{ historyReads: number }>({ kind: 'state' })).historyReads, allowedBefore.historyReads);
        await host.call({ kind: 'change', change: 'reset' });
      }
      assert.equal(desktopCompatibility(true, 'fixture-release', computerId, runtime.protocol, null).ready, false);
      await host.call({ kind: 'change', change: 'settings-only' });
      await assert.rejects(action(), /scope denied/);
      assert.equal((await settings(mac)).computerId, computerId);
      await host.call({ kind: 'change', change: 'reset' });
      for (const command of [{ action: 'history', checkout: true, repoId, open: true }, { action: 'list' },
        { action: 'history', checkout: true, repoId: 'private/repository' }] as const)
        await assert.rejects(action({}, { ...history, kind: 'workspaces', command }), /scope denied/);
      await assert.rejects(new ComputerSettingsService(mac.connection).call('saveComputerSettings', {
        computerId, patch: { machineName: 'Unsaved' }, expected: first.config, restart: false,
      }), { message: CONTROL_UNAVAILABLE_MESSAGE });

      await host.call({ kind: 'change', change: 'hold' });
      const stale = assert.rejects(action(), /authorization denied/);
      await host.call({ kind: 'change', change: 'revoke' });
      await host.call({ kind: 'change', change: 'release' });
      await stale;
      await host.call({ kind: 'change', change: 'reset' });

      const queuedViews: ConnectionView[] = [];
      const rendered = renderer;
      const flush = async () => {
        while (queuedViews.length) await rendered.change(queuedViews.shift()!);
      };
      let nullPresenceEvents = 0;
      let project = (view: ConnectionView) => { queuedViews.push(view); };
      const unsubscribe = mac.client.subscribe(event => {
        if (event.type !== 'connection') return;
        if (!event.presence) nullPresenceEvents++;
        project({ ...mac.connection.view, connected: event.connected, presence: event.presence });
      });
      // The baseline consumes the same real connection stream with no display projection.
      await renderer.change(mac.connection.view);
      await renderer.edit('unsaved baseline edit');
      mac.move(firstAddress);
      await flush();
      await until(() => !!mac.connection.view.presence);
      await flush();
      await renderer.waitForSettings();
      const baselineDirtyRetained = renderer.machineName() === 'unsaved baseline edit';
      const target = { id: checkout.id, repoId, revision: '1' };
      const routeView = async () => ({
        revision: 1, exclusiveSupported: true as const,
        accounts: [{ provider: 'codex' as const, id: 'current', label: 'Current computer account', source: 'current' as const, status: 'signed-in' as const }],
        logins: [],
        routing: { defaults: { codex: 'current', claude: 'current' }, rules: [
          { provider: 'codex' as const, accountId: 'current', scope: 'organization' as const, target: 'github.com/fixture', exclusive: true as const },
        ] },
        workspaceRoutes: [{ repoId, state: 'exclusive' as const, accountId: 'current', revision: '1' }],
      });
      const routes = new AccountRoutes();
      await routes.refresh([target], routeView, 'reset');
      const verifiedLock = routes.get(target)!;
      const border = (exclusiveAccount: Workspace['exclusiveAccount']) =>
        rendered.sidebar({ ...checkout, exclusiveAccount }).includes('is-exclusive');
      const recheck = routes.refresh([target], async () => { throw Error('Synthetic policy read unavailable'); }, 'reconnect');
      const baselineBorderChecking = border(routes.get(target));
      await recheck;
      const cached = savedCodeSnapshot({ version: 1, activeId: checkout.id, approvals: [], workReady: true,
        workspaces: [{ ...checkout, exclusiveAccount: verifiedLock }] });
      assert.ok(cached);
      console.log('baseline display observations', {
        dirtyRetained: baselineDirtyRetained,
        borderDuringRecheck: baselineBorderChecking,
        borderAfterFailedRecheck: border(routes.get(target)),
        savedLock: !!readCodeSnapshot('fixture', { getItem: () => cached })!.workspaces[0]?.exclusiveAccount,
      });

      let policy = routeView;
      const display = offlineDisplay(target, command => {
        assert.deepEqual(command.workspaces, [{ repoId }]);
        return policy();
      }, view => queuedViews.push(view));
      project = display.observe;
      display.observe(mac.connection.view);
      await display.settled();
      await flush();
      assert.equal(display.recheckMode(), 'reset');
      assert.equal(display.authorization(target)?.state, 'ready');
      await renderer.edit('unsaved across reconnects');

      let address = firstAddress;
      const reconnect: number[] = [];
      const nullsBefore = nullPresenceEvents;
      const holdPolicy = () => {
        let resolve!: (view: Awaited<ReturnType<typeof routeView>>) => void;
        const promise = new Promise<Awaited<ReturnType<typeof routeView>>>(done => { resolve = done; });
        policy = () => promise;
        return async () => { resolve(await routeView()); await display.settled(); };
      };
      const assertStaleDisplay = () => {
        assert.equal(display.authorization(target)?.state === 'ready', false);
        assert.equal(display.authorization(target)?.id, undefined);
        const lock = display.label(target);
        assert.equal(lock?.state, 'checking');
        const markup = rendered.sidebar({ ...checkout, exclusiveAccount: lock });
        assert.match(markup, /is-exclusive/);
        assert.match(markup, /Personal \(checking\)/);
        for (const candidate of [{ ...target, repoId: 'other/repo' }, { ...target, revision: '2' }]) {
          assert.equal(display.label(candidate), undefined);
          assert.equal(display.authorization(candidate)?.state === 'ready', false);
        }
      };
      for (let index = 0; index < 20; index++) {
        const clock = performance.now();
        const releasePolicy = holdPolicy();
        await host.call({ kind: 'change', change: 'address' });
        const next = address === firstAddress ? secondAddress : firstAddress;
        await assert.rejects(action({}, history, address), /address unavailable/);
        const nulls = nullPresenceEvents;
        mac.move(next);
        assert.equal(mac.client.presence, null);
        assert.ok(nullPresenceEvents > nulls);
        const offline = queuedViews[0];
        assert.equal(offline?.connected, false);
        assert.equal(offline.workReady, false);
        assert.equal(offline.presence?.computer?.id, computerId);
        assert.equal(offline.presence.daemonConnected, false);
        assertStaleDisplay();
        await flush();
        assert.equal(renderer.view.writable, false);
        assert.equal(renderer.machineName(), 'unsaved across reconnects');
        await until(() => !!mac.connection.view.presence);
        await flush();
        assert.equal(display.recheckMode(), 'reconnect');
        assertStaleDisplay();
        assert.equal(renderer.machineName(), 'unsaved across reconnects');
        await readHistory(mac);
        reconnect.push(performance.now() - clock);
        await releasePolicy();
        assert.equal(display.authorization(target)?.state, 'ready');
        address = next;
      }
      console.log('projected reconnects', { cycles: reconnect.length, nullPresenceEvents: nullPresenceEvents - nullsBefore });
      await sample(mac, [reads.macSettings, reads.macHistory]);

      for (const change of ['account', 'computer', 'sign-out'] as const) {
        const releasePolicy = holdPolicy();
        mac.move(address);
        await until(() => !!mac.connection.view.presence);
        await flush();
        assertStaleDisplay();
        await renderer.waitForSettings();
        await renderer.edit('private ' + change);
        assert.equal(renderer.view.dirty, true);
        if (change === 'computer') mac.observeUnavailablePair('other-computer');
        else project({ ...mac.connection.view, connected: false, presence: null,
          ...(change === 'account' ? { account: { ...account, id: 'other-account' } }
            : { auth: 'signed-out', account: undefined }),
        });
        await flush();
        assert.equal(renderer.view.loaded, null);
        assert.equal(renderer.view.dirty, false);
        assert.equal(display.label(target), undefined);
        await releasePolicy();
        assert.equal(display.label(target), undefined, 'late prior-owner result must not restore the label');
        assert.equal(display.authorization(target), undefined);
        assert.equal(renderer.view.loaded, null);
        policy = routeView;
        mac.move(address);
        await until(() => !!mac.connection.view.presence);
        await flush();
        await display.settled();
        await renderer.waitForSettings();
        assert.equal(display.recheckMode(), 'reset');
        assert.equal(renderer.machineName(), first.config.machineName);
        assert.equal(display.authorization(target)?.state, 'ready');
      }
      console.log('display invalidations', ['account change', 'paired-computer change', 'sign-out']);
      unsubscribe();
      const after = await host.call<Record<string, unknown>>({ kind: 'state' });
      for (const key of ['opened', 'revision', 'commandIds', 'turn', 'dataVersion']) assert.deepEqual(after[key], before[key], key + ' must stay unchanged');
      assert.deepEqual(after.networkAttempts, []);
      console.log('simulated address reconnect to history', distribution(reconnect));
      console.log('daemon dispatch counts', { settings: after.settingsReads, history: after.historyReads, denied: after.denied });
    } finally {
      await renderer?.close();
      for (const route of clients) route.client.close();
      await host.close();
    }
  }
  assert.deepEqual([...attempted], outboundBefore, 'the proposal never attempted a hosted request');
  console.log('cold child launch to Desktop read readiness', distribution(cold));
  for (const [name, samples] of Object.entries(reads)) console.log(name, distribution(samples));
});
