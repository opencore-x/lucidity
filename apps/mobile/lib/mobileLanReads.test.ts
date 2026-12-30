import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { CodeReadRoutes, type CodeReadRequest } from '@lucidity/shared';
import { pairedLanOwner, type PairedLanSelectionNative } from '../modules/paired-lan/transport';
import { MobileLanReads } from './mobileLanReads';

const scope = { accountId: 'fixture-account', deviceId: 'fixture-device', computerId: 'fixture-computer', protocol: 1 };
const history = { kind: 'workspaces', id: '01900000-0000-7000-8000-000000000010',
  command: { action: 'history', repoId: 'fixture', checkout: true, revision: '7' } } satisfies CodeReadRequest;
const snapshot = { workers: [], checkout: { repoId: 'fixture', conversationId: 'main', revision: '7' } };
const reply = { kind: 'workspaces', requestId: history.id, snapshot } as const;

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}

const lease = (expiresAt = Date.now() + 60_000) =>
  ({ id: 'fixture-lease', scope, read: { settings: true as const, history: { repoId: 'fixture', revision: '7' } }, expiresAt });

function fixture() {
  const state = {
    handle: 'identity-one', address: '192.168.4.2', unavailable: false, denied: false, discoveryFailed: false,
    selects: 0, lookups: 0, held: undefined as ReturnType<typeof gate> | undefined, expiresAt: Date.now() + 60_000,
    failure: undefined as { phase: 'select' | 'resolve' | 'probe' | 'read'; code: string } | undefined,
  };
  const failAt = (phase: NonNullable<typeof state.failure>['phase']) => {
    if (state.failure?.phase === phase) throw { code: state.failure.code };
  };
  const entered = gate();
  const posts: string[] = [];
  const canceled: string[] = [];
  let relays = 0;
  let listener: (() => void) | undefined;
  const native: PairedLanSelectionNative = {
    async select(...args) {
      state.selects++;
      failAt('select');
      if (state.denied || JSON.stringify(args) !== JSON.stringify(Object.values(scope))) throw { code: 'LAN_DENIED' };
      return { identityHandle: state.handle, hostname: 'paired.local', port: 3771 };
    },
    addListener(_event, callback) {
      listener = callback;
      return { remove: () => { listener = undefined; } };
    },
    async resolve(_id, handle) {
      assert.equal(handle, state.handle);
      state.lookups++;
      failAt('resolve');
      if (state.discoveryFailed) throw { code: 'LAN_FAILED' };
      return state.unavailable ? [] : [state.address];
    },
    async post(_id, handle, _host, _port, address, body) {
      posts.push(address);
      assert.equal(handle, state.handle);
      const envelope = JSON.parse(body);
      failAt(envelope.kind === 'paired-lan-probe' ? 'probe' : 'read');
      if (envelope.kind === 'paired-lan-probe') return { status: 200, body: JSON.stringify({
        scope, leaseId: 'fixture-lease', expiresAt: state.expiresAt,
      }) };
      assert.deepEqual(envelope.request, history);
      entered.open();
      await state.held?.wait;
      return { status: 200, body: JSON.stringify(reply) };
    },
    cancel(id) { canceled.push(id); },
  };
  const reads = new MobileLanReads(new CodeReadRoutes(), pairedLanOwner(native, () => lease(state.expiresAt)));
  reads.bind(scope);
  const relay = { pair: () => scope, async read() { relays++; return { state: 'ready', value: reply } as const; } };
  return { state, reads, relay, posts, canceled, entered, changed: () => listener?.(), relays: () => relays };
}

test('the supervisor can read with the React Native AbortSignal implementation', async t => {
  const requireNative = createRequire(require.resolve('react-native/package.json'));
  const { AbortController: NativeAbortController } = requireNative('abort-controller/dist/abort-controller');
  const original = globalThis.AbortController;
  globalThis.AbortController = NativeAbortController;
  const f = fixture();
  t.after(() => { f.reads.close(); globalThis.AbortController = original; });
  assert.equal(new AbortController().signal.throwIfAborted, undefined);
  assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
});

for (const phase of ['select', 'resolve', 'probe', 'read'] as const) {
  test(`an unusable phone key during ${phase} can read only through the same-computer relay`, async t => {
    const f = fixture();
    t.after(() => f.reads.close());
    f.state.failure = { phase, code: 'LAN_KEY_UNAVAILABLE' };
    const otherRelay = { ...f.relay, pair: () => ({ ...scope, computerId: 'another-computer' }) };
    assert.deepEqual(await f.reads.read(history, otherRelay), {
      state: 'denied', reason: 'This phone cannot use its paired Wi-Fi key.',
    });
    assert.equal(f.relays(), 0);
    assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
    assert.equal(f.relays(), 1);
    f.state.failure = undefined;
    assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
    assert.equal(f.relays(), 1, 'a key that can be used again restores direct reads');
  });
}

test('the iPhone locked-key handshake falls back and a bad server pin still stops the read', async t => {
  const f = fixture();
  t.after(() => f.reads.close());
  f.state.failure = { phase: 'read', code: 'LAN_UNREACHABLE' };
  assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
  f.state.failure = { phase: 'read', code: 'LAN_DENIED' };
  assert.equal((await f.reads.read(history, f.relay)).state, 'denied');
  assert.equal(f.relays(), 1);
});

test('on-demand mobile history discovers address changes and falls back only for unavailability', async t => {
  const f = fixture();
  t.after(() => f.reads.close());
  assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
  f.state.handle = 'identity-new-path';
  f.state.address = '192.168.4.9';
  f.changed();
  assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
  assert.deepEqual(f.posts, ['192.168.4.2', '192.168.4.2', '192.168.4.9', '192.168.4.9']);
  assert.equal(f.state.selects, 2);
  f.state.unavailable = true;
  assert.equal((await f.reads.read(history, f.relay)).state, 'ready');
  assert.equal(f.relays(), 1);
  // Repeat from a cold path where even the initial probe cannot reach the peer.
  f.changed();
  assert.equal((await f.reads.read(history, f.relay)).state, 'ready');
  assert.equal(f.relays(), 2);
  // A refused selection sends nothing to the Mac, so only an open relay may serve.
  f.state.denied = true;
  f.changed();
  const posts = f.posts.length;
  assert.equal((await f.reads.read(history, { ...f.relay, pair: () => undefined as never })).state, 'denied');
  assert.equal(f.relays(), 2);
  assert.equal((await f.reads.read(history, f.relay)).state, 'ready');
  assert.equal(f.relays(), 3);
  assert.equal(f.posts.length, posts);
});

test('an Apple discovery failure leaves the read to the bound relay until the network changes', async t => {
  const f = fixture();
  t.after(() => f.reads.close());
  // Apple DNS-SD uses this error when the system refuses local-network discovery.
  f.state.discoveryFailed = true;
  assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
  assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
  assert.equal(f.state.lookups, 1);
  assert.equal(f.relays(), 2);
  assert.deepEqual(f.posts, []);

  const wrongRelay = { ...f.relay, pair: () => ({ ...scope, computerId: 'another-computer' }) };
  assert.equal((await f.reads.read(history, wrongRelay)).state, 'denied');
  assert.equal(f.relays(), 2);

  f.state.discoveryFailed = false;
  f.state.handle = 'identity-restored';
  f.changed();
  assert.deepEqual(await f.reads.read(history, f.relay), { state: 'ready', value: reply });
  assert.deepEqual(f.posts, [f.state.address, f.state.address]);
  assert.equal(f.relays(), 2);
});

for (const change of ['withdraw', 'network', 'background', 're-pair', 'account', 'cancel'] as const) {
  test(`a pending native read cannot escape ${change}`, async t => {
    const f = fixture();
    t.after(() => f.reads.close());
    const controller = new AbortController();
    const held = gate();
    f.state.held = held;
    const reading = f.reads.read(history, f.relay, controller.signal);
    await Promise.race([f.entered.wait, reading.then(() => assert.fail('read settled before interruption'))]);
    if (change === 'background') f.reads.setForeground(false);
    else if (change === 're-pair') f.reads.bind({ ...scope, computerId: 'another-computer' });
    else if (change === 'account') f.reads.bind({ ...scope, accountId: 'another-account' });
    else if (change === 'cancel') controller.abort();
    else {
      f.state.denied = change === 'withdraw';
      f.state.handle = 'identity-rotated';
      f.changed();
    }
    if (change === 'cancel') await assert.rejects(reading, { name: 'AbortError' });
    else assert.equal((await reading).state, 'denied');
    assert.equal(f.canceled.length, 1);
    assert.equal(f.relays(), 0);
    held.open();
    if (change === 'background') f.reads.setForeground(true);
    if (change === 'background' || change === 'network') {
      f.state.held = undefined;
      assert.equal((await f.reads.read(history, f.relay)).state, 'ready');
    }
  });
}

test('an expired verified lease is never dialed again, and only the relay may serve the read', async t => {
  const f = fixture();
  t.after(() => f.reads.close());
  const realNow = Date.now;
  let expired = false;
  t.mock.method(Date, 'now', () => expired ? f.state.expiresAt : realNow());
  assert.equal((await f.reads.read(history, f.relay)).state, 'ready');
  expired = true;
  assert.equal((await f.reads.read(history, { ...f.relay, pair: () => undefined as never })).state, 'denied');
  assert.equal(f.relays(), 0);
  assert.equal((await f.reads.read(history, f.relay)).state, 'ready');
  assert.equal(f.relays(), 1);
  assert.equal(f.posts.length, 2);
});

test('cancelling the last waiter during discovery stops the probe before dialing', async t => {
  const entered = gate();
  const held = gate();
  let cancellations = 0;
  const owner = pairedLanOwner({
    async select() { return { identityHandle: 'fixture', hostname: 'fixture.local', port: 3771 }; },
    addListener: () => ({ remove() {} }),
    async resolve() { entered.open(); await held.wait; return ['192.168.4.2']; },
    async post() { return assert.fail('a cancelled probe dialed'); },
    cancel() { cancellations++; },
  }, lease);
  const reads = new MobileLanReads(new CodeReadRoutes(), owner);
  t.after(() => reads.close());
  reads.bind(scope);
  const controller = new AbortController();
  const read = reads.read(history, { pair: () => scope, read: async () => assert.fail('relay received a cancelled probe') },
    controller.signal);
  await Promise.race([entered.wait, read.then(() => assert.fail('probe settled before cancellation'))]);
  controller.abort();
  await assert.rejects(read, { name: 'AbortError' });
  held.open();
  await Promise.resolve();
  assert.equal(cancellations, 1);
});
