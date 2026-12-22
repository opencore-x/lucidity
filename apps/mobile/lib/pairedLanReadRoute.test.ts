import assert from 'node:assert/strict';
import test from 'node:test';
import { CodeReadRoutes, type CodeReadRequest } from '@lucidity/shared';
import { PairedLanReadError } from '@lucidity/shared/paired-lan-reads';
import { probeMobileLanReadRoute, type MobileLanTransport } from './pairedLanReadRoute';

const scope = { accountId: 'fixture-account', deviceId: 'fixture-phone', computerId: 'fixture-host', protocol: 1 };
const enrollment = { hostname: 'fixture.local', port: 3771, identityHandle: 'enrolled-fixture-handle' };
const request = { kind: 'workspaces', id: '01900000-0000-7000-8000-000000000010',
  command: { action: 'history', checkout: true, repoId: 'fixture/main', revision: '1' } } satisfies CodeReadRequest;
const reply = { kind: 'workspaces', requestId: request.id,
  snapshot: { workers: [], checkout: { repoId: 'fixture/main', revision: '1', conversationId: 'fixture-chat' } } } as const;
const noRelay = { pair: () => scope, read: async () => assert.fail('unexpected relay read') };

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
      assert.equal(signal, controller.signal);
      return ['8.8.8.8', address];
    },
    async post(handle, endpoint, body, signal, budget) {
      assert.equal(handle, enrollment.identityHandle);
      assert.equal(endpoint.hostname, enrollment.hostname);
      assert.equal(signal, controller.signal);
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
  assert.equal((await probeMobileLanReadRoute(routes, enrollment, transport, controller.signal)).state, 'ready');
  address = '192.168.2.2';
  assert.deepEqual(await routes.read(request, noRelay, controller.signal), { state: 'ready', value: reply });
  revoked = true;
  assert.equal((await routes.read(request, noRelay, controller.signal)).state, 'denied');
  assert.deepEqual(posts, ['192.168.2.1', '192.168.2.2', '192.168.2.2']);
});
