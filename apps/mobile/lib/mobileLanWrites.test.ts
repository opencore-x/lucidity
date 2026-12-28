import assert from 'node:assert/strict';
import test from 'node:test';
import { CodeRequestSchema, type CodeRequest, type FrozenCodeSend } from '@lucidity/shared';
import { PairedLanReadError } from '@lucidity/shared/paired-lan-reads';
import { PairedLanWriteSchema } from '@lucidity/shared/paired-lan-writes';
import { pairedLanOwner } from '../modules/paired-lan/transport';
import { mobileLanWrites } from './mobileLanWrites';
import type { MobileLanOwner } from './mobileLanReads';
import { OutboxRejected, OutboxRunner, type OutboxItem } from './outbox';
import type { LanGrant } from './pairedLanGrant';
import { MobileLanKeyUnavailable, MobileLanPermissionDenied, type MobileLanTransport } from './pairedLanReadRoute';
import { makeMobileCodeRequest } from './roomClient';
import { recoverOrSendCode } from './savedCodeDelivery';

const scope = { accountId: 'a', computerId: 'c', deviceId: 'this-phone', protocol: 1 };
const workerId = '01900000-0000-7000-8000-000000000021';
const id = '01900000-0000-7000-8000-000000000022';
const request = makeMobileCodeRequest({ id, workerId, repoId: 'repo', prompt: 'Saved text', revision: '7' });
const draft: OutboxItem = { id, key: `worker:${workerId}`, computerId: scope.computerId, repoId: 'repo', text: 'Saved text', createdAt: 0 };

function fixture() {
  const calls: string[] = [];
  let relayReady = true;
  let tenure: number | undefined = 3;
  let clock = Date.now();
  let active: LanGrant | undefined = { id: '01900000-0000-4000-8000-000000000023', scope,
    write: { worktrees: [{ repoId: 'repo', workerId }] }, writeTenure: tenure, read: { settings: true }, expiresAt: clock + 30_000,
    refused: () => { active = undefined; } };
  let saved: OutboxItem = draft;
  let frozen: FrozenCodeSend | undefined;
  let delivered: string | undefined;
  let posts = 0;
  const accepted = (digest: string) => ({ state: 'accepted' as const, requestId: id, revision: '7', requestDigest: digest });
  const transport: MobileLanTransport = {
    async resolveLocal() { calls.push('discover'); return ['127.0.0.1']; },
    post: async () => assert.fail('A write must use the write endpoint'),
    postWrite: async (_handle, _target, text) => {
      const { kind, binding, message } = PairedLanWriteSchema.parse(JSON.parse(text));
      calls.push(kind);
      assert.equal(binding.leaseId, active?.id);
      assert.equal(binding.expiresAt, active?.expiresAt);
      assert.deepEqual(binding.scope, scope);
      assert.equal(message.body, frozen?.body);
      assert.equal(message.digest, frozen?.digest);
      if (kind === 'paired-lan-send') { posts++; delivered = message.digest; }
      return { status: 200, body: JSON.stringify({ state: 'receipt', value: accepted(message.digest) }) };
    },
  };
  const owner: MobileLanOwner = {
    granted: () => active, replacement: async () => undefined,
    subscribe: () => { calls.push('subscribe'); return () => calls.push('unsubscribe'); },
    async select() {
      calls.push('select');
      return { enrollment: { hostname: 'fixture.local', port: 8192, identityHandle: 'key' }, transport };
    },
  };
  const connect = () => mobileLanWrites(owner, () => ({ scope, relayReady, tenure }), () => clock);
  let provider = connect();
  const host = {
    assertCurrent() {},
    verified: { provider: () => provider, target: () => scope, relayReady: () => relayReady },
    async save(wire: CodeRequest, value?: FrozenCodeSend) {
      calls.push('save');
      frozen = value;
      saved = { ...saved, sent: { wire, frozen } };
    },
    async receipt() {
      calls.push('relay receipt');
      return delivered ? accepted(delivered) : { state: 'missing' as const, requestId: id, revision: '7' };
    },
    send(wire: CodeRequest) {
      calls.push('relay send');
      assert.equal(JSON.stringify(CodeRequestSchema.parse(wire)), frozen?.body);
    },
    recover() { calls.push('accepted'); },
  };
  return { calls, host, owner, transport,
    get posts() { return posts; }, get active() { return active; },
    attempt: (wire = request) => recoverOrSendCode(saved, wire, '7', host),
    dropRelay: () => { relayReady = false; }, reopen: () => { relayReady = true; provider = connect(); },
    loseControl: () => { tenure = undefined; }, expire: () => { clock += 31_000; },
    removeGrant: () => { active = undefined; },
    renew: () => {
      active = { ...active!, id: '01900000-0000-4000-8000-000000000024', expiresAt: clock + 60_000 };
    },
  };
}

function useAppleBridge(f: ReturnType<typeof fixture>, post: (body: string) => Promise<{ status: number; body: string }>) {
  const apple = pairedLanOwner({
    supportsWrites: () => true,
    async select() { return { identityHandle: 'apple-selection', hostname: 'fixture.local', port: 8192 }; },
    addListener: () => ({ remove() {} }),
    async resolve() { return ['127.0.0.1']; },
    async post(_id, _handle, _host, _port, _address, body) {
      assert.equal(PairedLanWriteSchema.parse(JSON.parse(body)).kind, 'paired-lan-send');
      f.calls.push('apple post');
      return post(body);
    },
    cancel() {},
  });
  f.owner.select = apple.select;
}

for (const [code, relay] of [
  ['LAN_DENIED', []],
  ['LAN_FAILED', ['relay receipt', 'relay send']],
  ['LAN_UNREACHABLE', ['relay send']],
  ['LAN_PERMISSION_DENIED', ['relay send']],
] as const) {
  test(`the iPhone bridge maps ${code} during a write`, async () => {
    const f = fixture();
    useAppleBridge(f, async () => { throw { code }; });
    if (code === 'LAN_DENIED') await assert.rejects(f.attempt(), OutboxRejected);
    else await f.attempt();
    assert.ok(f.calls.includes('apple post'));
    assert.deepEqual(f.calls.filter(call => call.startsWith('relay')), relay);
  });
}

test('renewing the lease during an iPhone send checks the receipt before retrying', async () => {
  const f = fixture();
  const post = f.transport.postWrite!;
  useAppleBridge(f, async body => {
    // The agent accepted the old send, then the device retired its connection.
    await post('key', { hostname: 'fixture.local', port: 8192, address: '127.0.0.1' },
      body, new AbortController().signal, 200);
    f.renew();
    throw { code: 'LAN_FAILED' };
  });
  await f.attempt();
  assert.equal(f.posts, 1);
  assert.deepEqual(f.calls.slice(-2), ['relay receipt', 'accepted']);
});

test('one saved Worktree text reaches the agent over Wi-Fi and follows its accepted receipt', async () => {
  const f = fixture();
  await f.attempt();
  assert.deepEqual(f.calls, ['save', 'subscribe', 'select', 'discover', 'paired-lan-send', 'unsubscribe', 'accepted']);
  assert.equal(f.posts, 1);
});

test('a lease for reading every conversation still needs its own write list to send over Wi-Fi', async () => {
  const f = fixture();
  f.active!.read = { conversations: true, settings: true };
  delete f.active!.write;
  await f.attempt();
  assert.deepEqual(f.calls, ['save', 'relay send']);
  assert.equal(f.posts, 0);
});

test('a lost Wi-Fi reply during relay flapping is reconciled after reopening before another send', async () => {
  const f = fixture();
  const post = f.transport.postWrite!;
  f.transport.postWrite = async (...args) => {
    await post(...args);
    f.dropRelay();
    throw new PairedLanReadError('failed');
  };
  await assert.rejects(f.attempt(), /message is saved/);
  assert.equal(f.posts, 1);
  f.reopen();
  f.owner.select = async () => { throw new MobileLanPermissionDenied(); };
  await f.attempt();
  assert.deepEqual(f.calls.slice(-2), ['relay receipt', 'accepted']);
  assert.equal(f.posts, 1);
  assert.equal(f.calls.includes('relay send'), false);
});

test('an ambiguous LAN result uses a relay receipt before resending the same frozen request', async () => {
  const f = fixture();
  f.transport.postWrite = async (_handle, _target, text) => {
    const message = PairedLanWriteSchema.parse(JSON.parse(text)).message;
    assert.equal(message.id, id);
    assert.equal(message.body, JSON.stringify(CodeRequestSchema.parse(request)));
    throw new PairedLanReadError('failed');
  };
  await f.attempt();
  assert.deepEqual(f.calls.slice(-2), ['relay receipt', 'relay send']);
});

test('a reopened unsent draft keeps its original ID and saves its wire before the first dispatch', async () => {
  const f = fixture();
  f.dropRelay();
  f.reopen();
  await f.attempt();
  assert.equal(f.calls[0], 'save');
  assert.equal(f.posts, 1);
  assert.equal(f.calls.at(-1), 'accepted');
});

for (const problem of ['observer', 'expired', 'device removed locally', 'unlisted', 'phone permission', 'phone key', 'Mac asleep', 'old agent'] as const) {
  test(`${problem} uses the relay when Wi-Fi cannot send`, async () => {
    const f = fixture();
    if (problem === 'observer') f.loseControl();
    if (problem === 'expired') f.expire();
    if (problem === 'device removed locally') f.removeGrant();
    if (problem === 'unlisted') f.active!.write = { worktrees: [{ repoId: 'another', workerId }] };
    if (problem === 'phone permission') f.owner.select = async () => { throw new MobileLanPermissionDenied(); };
    if (problem === 'phone key') f.transport.postWrite = async () => { throw new MobileLanKeyUnavailable(); };
    if (problem === 'Mac asleep') f.transport.resolveLocal = async (_name, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    if (problem === 'old agent') f.transport.postWrite = async () => ({ status: 404, body: '' });
    await f.attempt();
    assert.deepEqual(f.calls.slice(-1), ['relay send']);
    assert.equal(f.calls.includes('relay receipt'), false);
  });
}

test('control moving in discovery prevents the Wi-Fi send', async () => {
  const f = fixture();
  f.transport.resolveLocal = async () => { f.loseControl(); return ['127.0.0.1']; };
  await f.attempt();
  assert.equal(f.posts, 0);
  assert.equal(f.calls.at(-1), 'relay send');
});

for (const phase of ['select', 'discovery'] as const) {
  test(`a phone-side denial during ${phase} retires the lease and sends over the relay without a receipt check`, async () => {
    const f = fixture();
    const refuse = async () => { throw new PairedLanReadError('denied'); };
    if (phase === 'select') f.owner.select = refuse;
    else f.transport.resolveLocal = refuse;
    await f.attempt();
    assert.equal(f.active, undefined);
    assert.equal(f.posts, 0);
    assert.deepEqual(f.calls.filter(call => call.startsWith('relay')), ['relay send']);
  });
}

for (const status of [401, 403, 200, 'bad certificate'] as const) {
  test(`Mac refusal ${status} keeps the saved message and never tries the relay`, async () => {
    const f = fixture();
    f.transport.postWrite = async () => {
      f.loseControl();
      if (status === 'bad certificate') throw new PairedLanReadError('denied');
      return { status, body: JSON.stringify({ state: 'denied', reason: 'The Mac revoked this device.' }) };
    };
    await assert.rejects(f.attempt(), OutboxRejected);
    assert.equal(f.calls[0], 'save');
    assert.equal(f.calls.some(call => call.startsWith('relay')), false);
  });
}

test('relay state changes do no LAN work when the outbox is empty', () => {
  const f = fixture();
  const never = () => assert.fail('An empty outbox should not run an attempt');
  const runner = new OutboxRunner({ items: () => [], ready: never, add: never, remove: never, patch: never, attempt: never });
  runner.start();
  f.dropRelay(); runner.kick();
  f.reopen(); runner.kick(true);
  runner.stop();
  assert.deepEqual(f.calls, []);
});
