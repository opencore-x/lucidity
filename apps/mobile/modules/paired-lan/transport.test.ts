import assert from 'node:assert/strict';
import test from 'node:test';
import { CodeReadRoutes } from '@lucidity/shared';
import { MobileLanReads } from '../../lib/mobileLanReads';
import type { PairedLanKeys } from '../../lib/pairedLanEnrollmentOwner';
import { appliedLanGrant } from '../../lib/pairedLanGrant';
import { probeMobileLanReadRoute } from '../../lib/pairedLanReadRoute';
import { bindPairedLanNative, eligiblePairedLanKeys, eligiblePairedLanOwner, type PairedLanNative, type PairedLanSelectionNative } from './transport';

const endpoint = { hostname: 'fixture.local', port: 3771, address: '192.168.1.2' };
const handle = 'fixture-handle';
const body = '{"kind":"paired-lan-probe"}';

test('the rollout gate and unsupported Android SDKs keep the existing relay path without loading native', () => {
  const loadNative = () => assert.fail('ineligible platform loaded the LAN bridge');
  for (const [platform, version] of [['android', 24], ['android', 34], ['ios', '17.0']] as const)
    assert.equal(eligiblePairedLanOwner(false, platform, version, loadNative), undefined);
  for (let sdk = 24; sdk < 34; sdk++)
    assert.equal(eligiblePairedLanOwner(true, 'android', sdk, loadNative), undefined, `SDK ${sdk}`);
  assert.equal(eligiblePairedLanOwner(true, 'android', '34', loadNative), undefined);
  assert.equal(eligiblePairedLanOwner(true, 'web', 0, loadNative), undefined);
});

test('Android enrollment needs API 34 and a complete native bridge, with both platforms behind the flag', () => {
  const native: PairedLanKeys = {
    async prepareIdentity() { return { handle, publicKey: 'fixture' }; },
    async signIdentity() { return 'fixture'; },
    async installIdentity() { return true; },
    async matchesIdentity() { return true; },
    async discardIdentity() {},
    async applyEnrollment() { return true; },
    withdrawEnrollment() { return true; },
  };
  const unexpected = () => assert.fail('ineligible build loaded native keys');
  assert.equal(eligiblePairedLanKeys(false, 'ios', '17.0', unexpected), undefined);
  assert.equal(eligiblePairedLanKeys(false, 'android', 34, unexpected), undefined);
  assert.equal(eligiblePairedLanKeys(true, 'android', 33, unexpected), undefined);
  assert.equal(eligiblePairedLanKeys(true, 'android', 34, () => ({ ...native, signIdentity: undefined } as unknown as PairedLanKeys)), undefined);
  assert.equal(eligiblePairedLanKeys(true, 'android', 34, () => native), native);
  assert.equal(eligiblePairedLanKeys(true, 'ios', '17.0', () => native), native);
});

for (const stage of ['select', 'discovery', 'post', 'read', 'host'] as const) {
  test(stage === 'host' ? 'a host permission refusal never reaches the relay' :
    `native permission denial at ${stage} leaves the read to the bound relay`, async t => {
    const scope = { accountId: 'fixture-account', deviceId: 'fixture-device', computerId: 'fixture-host', protocol: 1 };
    const expiry = Date.now() + 60_000;
    const request = { kind: 'getConfig', id: '01900000-0000-7000-8000-000000000010' } as const;
    let relays = 0, selections = 0;
    let invalidate!: () => void;
    const refuse = () => { throw Object.assign(new Error('Local access is off'), { code: 'LAN_PERMISSION_DENIED' }); };
    const owner = eligiblePairedLanOwner(true, 'android', 37, () => ({
      addListener(_event, listener) { invalidate = listener; return { remove() {} }; },
      async select() {
        selections++;
        if (stage === 'select') refuse();
        return { identityHandle: handle, hostname: endpoint.hostname, port: endpoint.port };
      },
      async resolve() {
        if (stage === 'discovery') refuse();
        return [endpoint.address];
      },
      async post(_id, _handle, _host, _port, _address, payload) {
        if (stage === 'host') return { status: 403, body: '' };
        if (stage === 'post' || (stage === 'read' && JSON.parse(payload).kind === 'paired-lan-read')) refuse();
        return { status: 200, body: JSON.stringify({ scope, leaseId: 'fixture-lease', expiresAt: expiry }) };
      },
      cancel() {},
    }))!;
    const reads = new MobileLanReads(new CodeReadRoutes(), owner);
    appliedLanGrant.set({ id: 'fixture-lease', scope, read: { settings: true }, expiresAt: expiry });
    t.after(() => { reads.close(); appliedLanGrant.withdraw(); });
    reads.bind(scope);
    const relay = { pair: () => scope, read: async () => { relays++; return { state: 'unavailable' } as const; } };
    if (stage === 'host') {
      assert.equal((await reads.read(request, relay)).state, 'denied');
      assert.equal(relays, 0);
      return;
    }
    assert.equal((await reads.read(request, relay)).state, 'unavailable');
    const selected = selections;
    assert.equal((await reads.read(request, relay)).state, 'unavailable');
    assert.deepEqual(await reads.read(request, { ...relay, pair: () => undefined }),
      { state: 'denied', reason: 'Local network access is off.' });
    assert.equal(selections, selected);
    assert.equal(relays, 2);
    invalidate();
    assert.equal((await reads.read(request, relay)).state, 'unavailable');
    assert.ok(selections > selected);
    const afterChange = selections;
    reads.setForeground(false);
    reads.setForeground(true);
    assert.equal((await reads.read(request, relay)).state, 'unavailable');
    assert.ok(selections > afterChange);
  });
}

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
    ['LAN_UNREACHABLE', 'unreachable'], ['LAN_DENIED', 'denied'], ['LAN_PERMISSION_DENIED', 'denied'], ['ETIMEDOUT', 'failed'],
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
