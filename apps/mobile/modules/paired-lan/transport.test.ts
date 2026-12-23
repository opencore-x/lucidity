import assert from 'node:assert/strict';
import test from 'node:test';
import { CodeReadRoutes } from '@lucidity/shared';
import { probeMobileLanReadRoute } from '../../lib/pairedLanReadRoute';
import { bindPairedLanNative, type PairedLanNative } from './transport';

const endpoint = { hostname: 'fixture.local', port: 3771, address: '192.168.1.2' };
const handle = 'fixture-handle';
const body = '{"kind":"paired-lan-probe"}';

test('absent native enrollment stays disabled and endpoint input cannot select credentials', async () => {
  const calls: unknown[][] = [];
  const native: PairedLanNative = {
    async resolve(...args) { calls.push(args); return [endpoint.address]; },
    async post(...args) { calls.push(args); return { status: 200, body: '{}' }; },
    cancel() { assert.fail('unexpected cancellation'); },
  };
  assert.equal(bindPairedLanNative(null, handle), undefined);
  assert.equal(bindPairedLanNative(native, ''), undefined);
  const transport = bindPairedLanNative(native, handle)!;
  const { signal } = new AbortController();
  await assert.rejects(transport.resolveLocal('fixture.example', signal), { code: 'denied' });
  await assert.rejects(transport.post('other-handle', endpoint, body, signal, 250), { code: 'denied' });
  await assert.rejects(transport.post(handle, { ...endpoint, address: '8.8.8.8' }, body, signal, 250), { code: 'denied' });
  assert.equal(calls.length, 0);
  assert.deepEqual(await transport.resolveLocal(endpoint.hostname, signal), [endpoint.address]);
  assert.deepEqual(await transport.post(handle, endpoint, body, signal, 250), { status: 200, body: '{}' });
  assert.deepEqual(calls.map(([, ...args]) => args), [
    [handle, endpoint.hostname],
    [handle, endpoint.hostname, endpoint.port, endpoint.address, body, 250],
  ]);
});

test('the native error code must explicitly identify a pre-connect failure for fallback', async () => {
  let code = 'LAN_UNREACHABLE';
  const native: PairedLanNative = {
    async resolve() { return [endpoint.address]; },
    async post() { throw Object.assign(new Error('fixture'), { code }); },
    cancel() {},
  };
  const transport = bindPairedLanNative(native, handle)!;
  for (const [fromNative, expected] of [
    ['LAN_UNREACHABLE', 'unreachable'], ['LAN_DENIED', 'denied'], ['ETIMEDOUT', 'failed'],
  ]) {
    code = fromNative!;
    await assert.rejects(transport.post(handle, endpoint, body, new AbortController().signal, 200), { code: expected });
  }
});

test('caller cancellation reaches native once and discards a late response', async () => {
  let pendingId: string | undefined;
  let release!: (value: { status: number; body: string }) => void;
  const response = new Promise<{ status: number; body: string }>(resolve => { release = resolve; });
  const cancellations: string[] = [];
  const native: PairedLanNative = {
    async resolve() { return [endpoint.address]; },
    post(id) { pendingId = id; return response; },
    cancel(id) { cancellations.push(id); },
  };
  const transport = bindPairedLanNative(native, handle)!;
  const controller = new AbortController();
  const pending = transport.post(handle, endpoint, body, controller.signal, 200);
  const reason = new Error('enrollment withdrawn');
  controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  assert.ok(pendingId);
  assert.deepEqual(cancellations, [pendingId]);
  release({ status: 200, body: '{}' });
  await response;
});

for (const stage of ['discovery', 'read'] as const) {
  test(`certificate expiry during ${stage} is terminal with no further dial or relay`, async () => {
    const scope = { accountId: 'fixture-account', deviceId: 'fixture-device', computerId: 'fixture-host', protocol: 1 };
    const routes = new CodeReadRoutes();
    routes.bind(scope);
    let enter!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    let expire!: () => void;
    const expired = new Promise<void>(resolve => { expire = resolve; });
    let resolutions = 0;
    let posts = 0;
    const denyAfterExpiry = async () => {
      enter();
      await expired;
      throw Object.assign(new Error('Fixture certificate expired'), { code: 'LAN_DENIED' });
    };
    const transport = bindPairedLanNative({
      async resolve() {
        if (++resolutions > 1 && stage === 'discovery') return denyAfterExpiry();
        return [endpoint.address, '192.168.1.3'];
      },
      async post() {
        if (++posts > 1) return denyAfterExpiry();
        return { status: 200, body: JSON.stringify({ scope, leaseId: 'fixture-lease', expiresAt: Date.now() + 60_000 }) };
      },
      cancel() {},
    }, handle)!;
    assert.equal((await probeMobileLanReadRoute(routes, { hostname: endpoint.hostname, port: endpoint.port,
      identityHandle: handle }, transport)).state, 'ready');
    const relay = { pair: () => scope, read: async () => assert.fail('relay received a denied read') };
    const read = routes.read({ kind: 'getConfig', id: '01900000-0000-7000-8000-000000000010' }, relay);
    await Promise.race([entered, read.then(() => assert.fail('read returned before expiry'))]);
    expire();
    assert.equal((await read).state, 'denied');
    assert.equal(posts, stage === 'discovery' ? 1 : 2);
  });
}
