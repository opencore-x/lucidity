import assert from 'node:assert/strict';
import test from 'node:test';
import { OFFLINE_READ_LEASE_MS, OfflineReadDenied, ScopedComputerReads, type OfflineReadSession } from './scopedReads.js';

const id = '01900000-0000-7000-8000-000000000099';
const scope = { repoId: 'fixture/checkout', revision: 'revision-1' };
const request = { id, kind: 'workspaces', command: { action: 'history', checkout: true, ...scope } };
const authority = () => ({ accountId: 'account', computerId: 'computer', protocol: 1 });

function fixture() {
  let now = 1000;
  let calls = 0;
  const peer = { accountId: 'account', deviceId: 'device', computerId: 'computer', protocol: 1 };
  const session: OfflineReadSession = { peer, compatible: true, lease: { ...peer, id: 'grant',
    issuedAt: now, expiresAt: now + OFFLINE_READ_LEASE_MS, history: { ...scope } } };
  const snapshot = { workers: [], checkout: { ...scope, conversationId: 'checkout' }, openedCheckouts: ['other'] };
  const reads = new ScopedComputerReads({ authority, now: () => now,
    config: () => assert.fail('Unexpected Settings read'), history: target => {
      calls++;
      assert.deepEqual(target, scope);
      return snapshot;
    } });
  return { session, snapshot, reads, calls: () => calls, expire: () => { now = session.lease.expiresAt; } };
}

test('valid offline reads return only the current scoped history projection', async () => {
  const f = fixture();
  assert.deepEqual(await f.reads.read(request, () => f.session), {
    kind: 'workspaces', requestId: id, snapshot: { workers: [], checkout: f.snapshot.checkout },
  });
  f.snapshot.checkout.revision = 'revision-2';
  await assert.rejects(f.reads.read(request, () => f.session), OfflineReadDenied);
});

test('invalid or incompatible authority is refused before accessing history', async () => {
  const cases: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.session.peer = { ...f.session.peer, accountId: 'wrong' }; },
    f => { f.session.peer = { ...f.session.peer, accountId: 'wrong' }; f.session.lease.accountId = 'wrong'; },
    f => { f.session.peer = { ...f.session.peer, deviceId: 'wrong' }; },
    f => { f.session.peer = { ...f.session.peer, computerId: 'wrong' }; f.session.lease.computerId = 'wrong'; },
    f => { f.session.peer = { ...f.session.peer, protocol: 2 }; },
    f => { f.session.compatible = false; },
    f => { f.session.lease.expiresAt++; },
    f => { f.session.lease.issuedAt++; },
    f => f.expire(),
  ];
  for (const change of cases) {
    const f = fixture();
    change(f);
    await assert.rejects(f.reads.read(request, () => f.session), OfflineReadDenied);
    assert.equal(f.calls(), 0);
  }
  const f = fixture();
  await assert.rejects(f.reads.read(request, () => undefined), OfflineReadDenied);
  assert.equal(f.calls(), 0);
});

test('the offline read boundary refuses other scopes and commands before doing work', async () => {
  const f = fixture();
  for (const command of [{ ...request.command, repoId: 'another/repo' }, { ...request.command, revision: 'wrong' },
    { ...request.command, open: true }, { ...request.command, before: id }, { action: 'list' }, { action: 'clear-history' }])
    await assert.rejects(f.reads.read({ ...request, command }, () => f.session), OfflineReadDenied);
  await assert.rejects(f.reads.read({ id, kind: 'getConfig' }, () => f.session), OfflineReadDenied);
  await assert.rejects(f.reads.read({ id, kind: 'setConfig', patch: {} }, () => f.session), OfflineReadDenied);
  assert.equal(f.calls(), 0);
});

test('worker history exposes only the granted worker and rejects archived rows', async () => {
  const { session } = fixture();
  const workerId = '01900000-0000-7000-8000-000000000010';
  const otherId = '01900000-0000-7000-8000-000000000011';
  session.lease.history = { repoId: scope.repoId, workerId, revision: '0' };
  const worker = { workerId, repoId: scope.repoId, title: 'Synthetic worker', brief: '',
    workspaceId: workerId, conversationId: 'worker', state: 'ready' as 'ready' | 'archived',
    createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() };
  const reads = new ScopedComputerReads({ authority, now: () => 1000,
    config: () => assert.fail('Unexpected Settings read'), history: () => ({ workers: [worker] }) });
  const workerRequest = { ...request, command: { action: 'history', repoId: scope.repoId, workerId } };
  const result = await reads.read(workerRequest, () => session);
  assert.equal(result.kind, 'workspaces');
  if (result.kind === 'workspaces') assert.deepEqual(result.snapshot.workers, [worker]);
  await assert.rejects(reads.read({ ...workerRequest, command: { ...workerRequest.command, workerId: otherId } }, () => session), OfflineReadDenied);
  worker.state = 'archived';
  await assert.rejects(reads.read(workerRequest, () => session), OfflineReadDenied);
});

test('a result held across a lease change is withheld', async () => {
  const f = fixture();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const reads = new ScopedComputerReads({ authority, now: () => 1000,
    config: () => assert.fail('Unexpected Settings read'), history: async () => { await held; return f.snapshot; } });
  const answer = reads.read(request, () => f.session);
  const denied = assert.rejects(answer, OfflineReadDenied);
  f.session.lease.id = 'replacement';
  release();
  await denied;
});
