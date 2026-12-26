import assert from 'node:assert/strict';
import test from 'node:test';
import { CodeReadRoutes, type CodeReadRequest, type HarnessResponse } from '@lucidity/shared';
import { PairedLanReadError } from '@lucidity/shared/paired-lan-reads';
import { probeMobileLanReadRoute, type MobileLanTransport } from './pairedLanReadRoute';

const scope = { accountId: 'fixture-account', deviceId: 'fixture-phone', computerId: 'fixture-host', protocol: 1 };
const enrollment = { hostname: 'fixture.local', port: 3771, identityHandle: 'enrolled-fixture-handle' };
const request = { kind: 'workspaces', id: '01900000-0000-7000-8000-000000000010',
  command: { action: 'history', checkout: true, repoId: 'fixture/main', revision: '1' } } satisfies CodeReadRequest;
const reply = { kind: 'workspaces', requestId: request.id,
  snapshot: { workers: [], checkout: { repoId: 'fixture/main', revision: '1', conversationId: 'fixture-chat' } } } satisfies HarnessResponse;
const noRelay = { pair: () => scope, read: async () => assert.fail('unexpected relay read') };

function signalGate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}

for (const withdrawn of ['enrollment', 'transport'] as const) {
  test(`withdrawing the ${withdrawn} denies a held read and blocks new reads until re-enrollment`, async () => {
    const routes = new CodeReadRoutes();
    routes.bind(scope);
    const entered = signalGate();
    const delayed = signalGate();
    const posts: string[] = [];
    let pendingSignal: AbortSignal | undefined;
    const transport: MobileLanTransport = {
      async resolveLocal() { return ['192.168.2.1']; },
      async post(handle, _endpoint, body, signal) {
        posts.push(handle);
        const input = JSON.parse(body);
        if (input.kind === 'paired-lan-probe') {
          return { status: 200, body: JSON.stringify({ scope, leaseId: handle, expiresAt: Date.now() + 60_000 }) };
        }
        if (handle === enrollment.identityHandle && !pendingSignal) {
          pendingSignal = signal;
          entered.open();
          await delayed.wait;
        }
        return { status: 200, body: JSON.stringify(reply) };
      },
    };
    const first = await probeMobileLanReadRoute(routes, enrollment, transport);
    assert.equal(first.state, 'ready');
    const held = routes.read(request, noRelay);
    await entered.wait;
    const retired = probeMobileLanReadRoute(routes, withdrawn === 'enrollment' ? undefined : enrollment,
      withdrawn === 'transport' ? undefined : transport);
    try {
      assert.equal((await routes.read(request, noRelay)).state, 'denied');
      assert.equal((await retired).state, 'denied');
      assert.equal(pendingSignal?.aborted, true);
      assert.equal((await held).state, 'denied');
      assert.equal((await first.value.read(request)).state, 'denied');
      assert.deepEqual(posts, [enrollment.identityHandle, enrollment.identityHandle]);

      const renewed = { ...enrollment, identityHandle: 'new-handle' };
      assert.equal((await probeMobileLanReadRoute(routes, renewed, transport)).state, 'ready');
      assert.deepEqual(await routes.read(request, noRelay), { state: 'ready', value: reply });
      assert.deepEqual(posts.slice(2), ['new-handle', 'new-handle']);
    } finally {
      delayed.open();
    }
  });
}

test('a replacement handle verifies while the retired native probe is still pending', async () => {
  const routes = new CodeReadRoutes();
  routes.bind(scope);
  const entered = signalGate();
  const delayed = signalGate();
  const posts: string[] = [];
  let pendingSignal: AbortSignal | undefined;
  const transport: MobileLanTransport = {
    async resolveLocal() { return ['192.168.2.1']; },
    async post(handle, _endpoint, body, signal) {
      posts.push(handle);
      if (handle === enrollment.identityHandle) {
        pendingSignal = signal;
        entered.open();
        await delayed.wait;
      }
      const input = JSON.parse(body);
      if (input.kind === 'paired-lan-probe') {
        return { status: 200, body: JSON.stringify({ scope, leaseId: handle, expiresAt: Date.now() + 60_000 }) };
      }
      assert.equal(input.binding.leaseId, 'new-handle');
      return { status: 200, body: JSON.stringify(reply) };
    },
  };
  const stale = probeMobileLanReadRoute(routes, enrollment, transport);
  await entered.wait;
  try {
    const updated = probeMobileLanReadRoute(routes, { ...enrollment, identityHandle: 'new-handle' }, transport);
    assert.equal(pendingSignal?.aborted, true);
    assert.equal((await stale).state, 'denied');
    assert.equal((await updated).state, 'ready');
  } finally {
    delayed.open();
  }
  assert.deepEqual(await routes.read(request, noRelay), { state: 'ready', value: reply });
  assert.deepEqual(posts, [enrollment.identityHandle, 'new-handle', 'new-handle']);
});

test('mobile LAN does not register a route without a native transport and enrolled identity', async () => {
  const routes = new CodeReadRoutes();
  routes.bind(scope);
  const transport: MobileLanTransport = {
    async resolveLocal() { return assert.fail('Unexpected discovery'); },
    async post() { return assert.fail('Unexpected authenticated request'); },
  };
  for (const [identity, native] of [[enrollment, undefined], [undefined, transport],
    [{ ...enrollment, identityHandle: '' }, transport]] as const) {
    assert.deepEqual(await probeMobileLanReadRoute(routes, identity, native), { state: 'unavailable' });
  }
  assert.deepEqual(await routes.read(request, { pair: () => undefined, read: noRelay.read }), { state: 'unavailable' });
});

test('mobile re-resolves the enrolled hostname and uses the same native credential after an address change', async () => {
  const routes = new CodeReadRoutes();
  routes.bind(scope);
  const binding = { scope, leaseId: 'fixture-lease', expiresAt: Date.now() + 60_000 };
  const posts: string[] = [];
  let address = '192.168.2.1';
  let revoked = false;
  const controller = new AbortController();
  const transport: MobileLanTransport = {
    async resolveLocal(hostname, signal) {
      assert.equal(hostname, enrollment.hostname);
      assert.equal(signal.aborted, false);
      return ['8.8.8.8', address];
    },
    async post(handle, endpoint, body, signal, budget) {
      assert.equal(handle, enrollment.identityHandle);
      assert.equal(endpoint.hostname, enrollment.hostname);
      assert.equal(signal.aborted, false);
      assert.ok(budget > 0 && budget <= 800);
      posts.push(endpoint.address);
      const input = JSON.parse(body);
      if (input.kind === 'paired-lan-probe') {
        assert.deepEqual(input.scope, scope);
        return { status: 200, body: JSON.stringify(binding) };
      }
      assert.deepEqual(input, { kind: 'paired-lan-read', binding, request });
      if (revoked) throw new PairedLanReadError('denied');
      return { status: 200, body: JSON.stringify(reply) };
    },
  };
  const first = probeMobileLanReadRoute(routes, enrollment, transport, controller.signal);
  const same = probeMobileLanReadRoute(routes, { ...enrollment }, transport, controller.signal);
  assert.equal((await first).state, 'ready');
  assert.equal((await same).state, 'ready');
  assert.deepEqual(posts, ['192.168.2.1']);
  address = '192.168.2.2';
  assert.deepEqual(await routes.read(request, noRelay, controller.signal), { state: 'ready', value: reply });
  const known = address;
  address = '8.8.4.4';
  let relayReads = 0;
  const matchingRelay = { pair: () => scope, async read() {
    relayReads++;
    return { state: 'ready' as const, value: reply };
  } };
  assert.deepEqual(await routes.read(request, matchingRelay), { state: 'ready', value: reply });
  assert.equal(relayReads, 1);
  address = known;
  revoked = true;
  assert.equal((await routes.read(request, noRelay, controller.signal)).state, 'denied');
  assert.deepEqual(posts, ['192.168.2.1', '192.168.2.2', '192.168.2.2']);
});
