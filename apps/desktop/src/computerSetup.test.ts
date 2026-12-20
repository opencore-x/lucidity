import assert from 'node:assert/strict';
import test from 'node:test';
import { ComputerSetup } from './computerSetup.js';
import type { ConnectionView } from './protocol.js';
import type { LocalIdentity } from './localPairing.js';

const first = '2026-12-16T10:00:00.000Z', next = '2026-12-17T10:00:00.000Z';
const runtime: NonNullable<ConnectionView['presence']>['runtime'] = { protocol: 1, managedUpdates: 1, features: [], permissions: [],
  defaults: { chat: 'claude', code: 'codex' }, providers: {
    claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
  } };
const code = 'B'.repeat(24);
function fixture(initial: string | null = 'old', slow = false) {
  const host = (id: string | null, pairedAt = first) => id ? { id, name: 'PC', pairedAt, lastSeenAt: pairedAt } : null;
  const view: ConnectionView = { auth: 'signed-in', connected: true, account: { id: 'a', name: 'A', email: 'a@example.com' },
    presence: { type: 'presence', daemonConnected: false, computer: host(initial) } };
  const state = {
    failAt: '', credential: 'desktop', remote: host(initial), local: {} as LocalIdentity,
    activeWork: false, drop: false, approved: false, owner: 'a', preparationError: undefined as Error | undefined, target: 'new',
    afterBegin: () => {}, afterApproval: () => {}, attempt: 0, offline: false, httpStatus: 200, startFailed: false,
  };
  const events: string[] = [];
  const diagnostics: { event: string; phase: string; reason: string; elapsedMs: number }[] = [];
  const fail = (phase: string) => {
    if (state.failAt === phase) throw Error('private-path ' + state.credential + ' ' + code + ' a@example.com');
  };
  const controller = new ComputerSetup({
    diagnostic: (event, details) => diagnostics.push({ event, ...details }),
    readyTimeoutMs: slow ? undefined : 0, apiUrl: 'https://api.example.com', credential: () => state.credential, view: () => view,
    local: { identity: async () => { fail('identity'); return state.local; },
      pendingOwner: async c => { fail('approval'); return c === code && state.approved ? state.owner : undefined; },
      approvedPending: async (user, id) => state.approved && user === state.owner && id === state.target ? code : undefined },
    refresh: async () => { events.push('refresh'); },
    setup: { state: async () => ({ available: true, running: false }),
      async withSession(work) {
        events.push('prepare');
        if (state.preparationError) throw state.preparationError;
        return work(async (route, body) => {
          events.push(route);
          fail(route);
          if (route === 'begin') {
            assert.deepEqual(body, { accountId: 'a', replaceConfigHash: state.local.configHash });
            state.afterBegin();
            return { code };
          }
          if (route === 'poll') return { status: state.approved ? 'approved' : 'pending' };
          if (route === 'finish') {
            state.local = { id: state.target, owner: state.owner };
            state.approved = false;
          }
          if (route === 'start-background') {
            view.presence!.computer = state.remote;
            if (state.startFailed) throw Error('private installer path');
            view.presence!.daemonConnected = !state.offline;
            view.presence!.runtime = state.offline ? null : runtime;
          }
          return { ok: true };
        });
      } },
    fetch: async (url, options) => {
      fail('network');
      if (state.httpStatus !== 200) return new Response('private proxy details', { status: state.httpStatus });
      const path = new URL(String(url)).pathname;
      assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer desktop');
      assert.equal(options?.redirect, 'error');
      if (options?.method === 'POST') {
        const action = path.split('/').at(-1)!;
        events.push(action);
        state.attempt++;
        const input = JSON.parse(String(options.body));
        assert.deepEqual(input, { expectedComputerId: initial, ...(initial ? { expectedPairedAt: first } : {}),
          ...(action === 'switch' ? { code } : {}) });
        state.remote = action === 'switch' ? host(state.target, next) : null;
        state.approved = action === 'switch';
        state.afterApproval();
        if (state.failAt === 'server') return new Response('private-path', { status: 503 });
        if (state.drop) throw Error('no response');
      }
      return Response.json(state.remote ? { computerId: state.remote.id, pairedAt: state.remote.pairedAt,
        activeWork: state.activeWork, sharedCredential: true } : {});
    },
  });
  const change = (disconnect = false) => controller.change(disconnect ? 'disconnectComputer' : 'switchComputer', { expectedComputerId: initial, expectedPairedAt: first });
  return { controller, view, state, events, change, diagnostics };
}

test('reading the chooser keeps the payload packed, confirms the exact host and prepares before replacing', async () => {
  const { controller, state, events, change } = fixture();
  assert.equal((await change()).status, 'changed');
  assert.equal((await controller.info()).sharedCredential, true);
  assert.deepEqual(events, []);
  state.local = { owner: 'a', configHash: 'hash' };
  const [result] = await Promise.all([change(), change()]);
  assert.equal(result.status, 'connected');
  assert.equal(result.computerId, 'new');
  assert.deepEqual(events, ['prepare', 'begin', 'poll', 'switch', 'finish', 'start-background', 'refresh']);
  assert.equal(state.attempt, 1);
});

test('account changes, stale pairings, busy hosts and damaged payloads leave the original host alone', async () => {
  for (const reason of ['stale', 'account', 'busy', 'damaged', 'foreign', 'unknown']) {
    const { controller, state, change } = fixture();
    await controller.info();
    if (reason === 'stale') state.remote!.pairedAt = next;
    if (reason === 'account') state.afterBegin = () => { state.credential = 'other'; };
    if (reason === 'busy') state.activeWork = true;
    if (reason === 'damaged') state.preparationError = Error('corrupt archive');
    if (reason === 'foreign') state.local = { configHash: 'hash', owner: 'b' };
    if (reason === 'unknown') state.local = { configHash: 'hash' };
    assert.match((await change()).status, /failed|changed/);
    assert.equal(state.attempt, 0, reason);
  }
});

test('a lost switch response is reconciled via the exact approval without a second mutation', async () => {
  const { controller, state, change } = fixture();
  await controller.info();
  state.drop = true;
  assert.equal((await change()).status, 'connected');
  assert.equal(state.attempt, 1);
});

test('a pending credential for another user can never finish local setup', async () => {
  const { controller, state, events, change } = fixture();
  await controller.info();
  state.afterApproval = () => { state.owner = 'b'; };
  assert.equal((await change()).status, 'changed');
  assert.equal(events.includes('finish'), false);
});

test('disconnect only removes the confirmed pairing and checks uncertain results', async () => {
  const { controller, state, change, events } = fixture();
  await controller.info();
  state.drop = true;
  assert.equal((await change(true)).status, 'checking');
  assert.equal((await controller.info()).status, 'disconnected');
  assert.deepEqual(events, ['disconnect']);
});

test('first setup pairs locally, verified repair reuses credentials and unverified repair fails closed', async () => {
  const fresh = fixture(null);
  await fresh.controller.start();
  assert.equal(fresh.state.attempt, 1);
  const existing = fixture();
  await assert.rejects(existing.controller.start());
  existing.state.local = { id: 'old', owner: 'a' };
  await existing.controller.start();
  assert.deepEqual(existing.events, ['prepare', 'start-background', 'refresh']);
});

test('remote use and offline events never start a local installer, verified migration runs once', async () => {
  const { controller, state, view, events } = fixture();
  view.connected = false;
  controller.onConnection();
  view.connected = true;
  state.local = { id: 'old', owner: 'a' };
  controller.onConnection();
  controller.onConnection();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['prepare', 'start-background', 'refresh']);
  const other = fixture();
  other.controller.onConnection();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(other.events, []);
});

test('a restart finishes an approved local pairing without switching a second time', async () => {
  const { state, controller, events } = fixture('new');
  state.local = { id: 'new' };
  state.approved = true;
  await controller.start();
  assert.deepEqual(events, ['prepare', 'finish', 'start-background', 'refresh']);
});

test('service registration alone does not mark a switch connected', async () => {
  const { state, controller, change } = fixture();
  state.offline = true;
  await controller.info();
  const result = await change();
  assert.equal(result.status, 'failed');
  assert.match(result.message ?? '', /not connected/);
  assert.equal(state.attempt, 1);
});

test('a refreshed status cannot authorize a confirmation opened before a same-ID re-pair', async () => {
  for (const disconnect of [true, false]) {
    const { controller, change, state, view } = fixture();
    await controller.info();
    state.remote!.pairedAt = next;
    view.presence!.computer!.pairedAt = next;
    await controller.info();
    assert.equal((await change(disconnect)).status, 'changed');
    assert.equal(state.attempt, 0);
  }
});

test('fresh account waits past 51s for managed startup and the matching compatibility confirmation', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { controller, state, view, events } = fixture(null, true);
  state.offline = true;
  assert.equal((await controller.info()).computerId, undefined);
  const starting = controller.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.at(-1), 'start-background');
  const advance = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await controller.info()).status, 'preparing');
    assert.equal(events.includes('refresh'), false);
  };
  await advance(51_000);
  view.presence!.daemonConnected = true;
  view.workReady = true;
  await advance(2_000);
  view.presence!.runtime = runtime;
  view.workReady = false;
  view.compatibility = 'checking';
  await advance(5_000);
  view.workReady = true;
  t.mock.timers.tick(500);
  assert.equal((await starting).message, undefined);
  assert.equal((await controller.info()).status, 'connected');
  assert.deepEqual(events, ['prepare', 'begin', 'poll', 'switch', 'finish', 'start-background', 'refresh']);
});

test('a bounded first launch can retry the saved installation without a second pairing write', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { controller, state, events, diagnostics } = fixture(null, true);
  state.offline = true;
  const starting = controller.start();
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(120_000);
  assert.match((await starting).message!, /pairing is saved/);
  assert.deepEqual(diagnostics, [{ event: 'computer-setup-failed', phase: 'registration', reason: 'initialization', elapsedMs: 120_000 }]);
  state.offline = false;
  await controller.start();
  assert.equal((await controller.info()).status, 'connected');
  assert.equal(state.attempt, 1);
  assert.deepEqual(events.slice(-3), ['prepare', 'start-background', 'refresh']);
});

test('setup only suggests freeing space for storage errors', async () => {
  for (const code of ['ENOSPC', 'EDQUOT', 'EACCES', undefined]) {
    const { controller, state } = fixture(null);
    state.preparationError = Object.assign(Error('private installer path'), { code });
    const message = (await controller.start()).message!;
    assert.equal(/disk space/i.test(message), code === 'ENOSPC' || code === 'EDQUOT');
    assert.doesNotMatch(message, /private installer path|reinstall/i);
    assert.equal(state.attempt, 0);
  }
});

test('setup distinguishes sign-in, initialization, compatibility and network failures without leaking diagnostics', async () => {
  for (const status of [401, 403, 503]) {
    const { controller, state, diagnostics } = fixture(null);
    state.httpStatus = status;
    assert.match((await controller.start()).message!, status === 503 ? /Lucidity server/ : /Sign in again/);
    assert.equal(diagnostics[0]?.reason, status === 503 ? 'server' : 'sign-in');
    assert.equal(state.attempt, 0);
  }
  const fresh = fixture(null);
  fresh.state.preparationError = Error('corrupt archive');
  assert.match((await fresh.controller.start()).message!, /local installer/);
  fresh.state.preparationError = undefined;
  fresh.state.startFailed = true;
  const serviceMessage = (await fresh.controller.start()).message!;
  assert.match(serviceMessage, /background service/);
  assert.doesNotMatch(serviceMessage, /disk space|private installer path/i);
  fresh.state.startFailed = false;
  fresh.view.workReady = false;
  fresh.view.compatibility = 'checking';
  assert.match((await fresh.controller.start()).message!, /verify compatibility/);
  fresh.view.compatibility = 'blocked';
  fresh.view.message = 'Update Lucidity Build on this device to continue.';
  assert.equal((await fresh.controller.start()).message, fresh.view.message);
  fresh.view.signInRequired = true;
  assert.match((await fresh.controller.start()).message!, /Sign in again/);
  assert.equal(fresh.state.attempt, 1);
  assert.equal(fresh.events.includes('refresh'), false);
  assert.deepEqual(fresh.diagnostics.map(d => d.reason), ['initialization', 'initialization', 'compatibility', 'compatibility', 'sign-in']);
  assert.equal(fresh.events.filter(event => event === 'start-background').length, 2, 'compatibility retries reuse the running service');
});

test('socket open alone neither starts a migration nor completes a verified restore', async () => {
  const { view, state, controller, events } = fixture();
  state.local = { id: 'old', owner: 'a' };
  view.presence!.daemonConnected = true;
  controller.onConnection();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, []);
  view.presence!.daemonConnected = false;
  controller.onConnection();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await controller.info()).status, 'connected');
});

test('local phase failures report only a safe message and bounded diagnostic fields', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  for (const [phase, message] of [
    ['identity', /local settings/], ['begin', /start pairing/], ['poll', /check approval/],
    ['approval', /saved approval/], ['finish', /finish local pairing/],
  ] as const) {
    const { state, controller, diagnostics } = fixture(null);
    state.failAt = phase;
    const result = await controller.start();
    assert.match(result.message!, message);
    assert.doesNotMatch(result.message!, /network|private-path|desktop|BBBB|@example/);
    assert.deepEqual(diagnostics, [{ event: 'computer-setup-failed', phase, reason: 'local', elapsedMs: 0 }]);
    if (phase === 'finish') {
      assert.equal(state.attempt, 1);
      assert.equal(state.approved, true);
    }
  }
});

test('repeated failed status reads log once and do not expose network or server details', async () => {
  const { state, controller, diagnostics } = fixture(null);
  state.failAt = 'network';
  for (let i = 0; i < 4; i++) assert.match((await controller.info()).message!, /Check your network/);
  state.failAt = '';
  state.httpStatus = 503;
  for (let i = 0; i < 4; i++) assert.match((await controller.info()).message!, /Lucidity server/);
  assert.deepEqual(diagnostics.map(d => [d.phase, d.reason]), [['pairing', 'network'], ['pairing', 'server']]);
  assert.doesNotMatch(JSON.stringify(diagnostics), /private|desktop|BBBB|@example/);
  state.httpStatus = 200;
  assert.equal((await controller.info()).status, 'idle');
  state.failAt = 'network';
  await controller.info();
  assert.equal(diagnostics.length, 3);
});

test('server failures after a write preserve polling and reconciliation without another mutation', async () => {
  for (const disconnect of [false, true]) {
    const { state, controller, change, diagnostics } = fixture();
    await controller.info();
    state.failAt = 'server';
    const result = await change(disconnect);
    assert.equal(result.status, disconnect ? 'checking' : 'connected');
    if (disconnect) {
      assert.equal((await controller.info()).status, 'disconnected');
      assert.equal(diagnostics[0]?.reason, 'server');
    }
    assert.equal(state.attempt, 1);
  }
});

test('a failed local finish reconciles the saved approval with no second switch', async () => {
  const { controller, state, view, diagnostics } = fixture(null);
  state.failAt = 'finish';
  state.afterApproval = () => {
    state.local = { id: state.target };
    view.presence!.computer = state.remote;
  };
  assert.match((await controller.start()).message!, /finish local pairing/);
  state.failAt = '';
  assert.equal((await controller.info()).status, 'connected');
  assert.equal(state.attempt, 1);
  assert.deepEqual(diagnostics.map(d => d.phase), ['finish']);
});
