import assert from 'node:assert/strict';
import test from 'node:test';
import { OfflineReadDenied, OfflineReadMoved, ScopedComputerReads, type OfflineReadSession } from './scopedReads.js';
import { PAIRED_LAN_LEASE_MS } from '@lucidity/shared/paired-lan-enrollment';

const id = '01900000-0000-7000-8000-000000000099';
const scope = { repoId: 'fixture/checkout', revision: 'revision-1' };
const request = { id, kind: 'workspaces', command: { action: 'history', checkout: true, ...scope } };
const authority = () => ({ accountId: 'account', computerId: 'computer', protocol: 1 });

function fixture() {
  let now = 1000;
  let calls = 0;
  const peer = { accountId: 'account', deviceId: 'device', computerId: 'computer', protocol: 1 };
  const session: OfflineReadSession = { peer, compatible: true, lease: { ...peer, id: 'grant',
    issuedAt: now, expiresAt: now + PAIRED_LAN_LEASE_MS, history: { ...scope } } };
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

test('a history reply says that older turns exist, for a leased and a same-Mac read', async () => {
  const f = fixture();
  Object.assign(f.snapshot, { nextBefore: 'older-run' });
  const reply = await f.reads.read(request, () => f.session) as { snapshot: { nextBefore?: string } };
  assert.equal(reply.snapshot.nextBefore, 'older-run');
});

test('only a leased Main that moved on is told apart from other refusals', async () => {
  const f = fixture();
  f.snapshot.checkout.revision = 'revision-2';
  await assert.rejects(f.reads.read(request, () => f.session), OfflineReadMoved);
  const plain = (error: unknown) => error instanceof OfflineReadDenied && !(error instanceof OfflineReadMoved);
  await assert.rejects(f.reads.read({ ...request, command: { ...request.command, revision: 'revision-2' } }, () => f.session), plain);
  f.snapshot.checkout.repoId = 'other';
  await assert.rejects(f.reads.read(request, () => f.session), plain);
  f.snapshot.checkout.repoId = scope.repoId;
  // A lease that ends while the history is read says nothing about the conversation.
  let asked = 0;
  await assert.rejects(f.reads.read(request, () => ++asked === 1 ? f.session : undefined), plain);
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

const discover = (page?: unknown) => ({ id, kind: 'discoverWorkspaces', ...(page === undefined ? {} : { page }) });

test('discovery lists only the granted Main conversation at its current revision', async () => {
  const f = fixture();
  // Extra registry data in the snapshot must not leak into discovery.
  Object.assign(f.snapshot.checkout, { path: '/Users/synthetic/repo', branch: 'main' });
  assert.deepEqual(await f.reads.read(discover(), () => f.session), {
    kind: 'workspaceDiscovery', requestId: id, workspaces: [{ repoId: scope.repoId, label: 'Main', revision: 'revision-1' }],
  });
  assert.equal(f.calls(), 1);
  // A cleared conversation has a new revision the lease does not cover. Nothing is listed.
  f.snapshot.checkout.revision = 'revision-2';
  assert.deepEqual(await f.reads.read(discover(), () => f.session), { kind: 'workspaceDiscovery', requestId: id, workspaces: [] });
  // A settings-only lease covers no conversation and reads no history.
  const settingsOnly = fixture();
  delete settingsOnly.session.lease.history;
  settingsOnly.session.lease.settings = true;
  assert.deepEqual(await settingsOnly.reads.read(discover(), () => settingsOnly.session), { kind: 'workspaceDiscovery', requestId: id, workspaces: [] });
  assert.equal(settingsOnly.calls(), 0);
});

test('discovery omits a Main checkout the daemon policy refuses and any unreadable scope', async () => {
  const { session } = fixture();
  for (const history of [() => { throw new OfflineReadDenied(); }, () => { throw new Error('This repository is not available on the paired computer.'); },
    async () => ({ workers: [], checkout: { repoId: 'another/repo', conversationId: 'x', revision: 'revision-1' } })]) {
    const reads = new ScopedComputerReads({ authority, now: () => 1000, config: () => assert.fail('Unexpected Settings read'), history });
    assert.deepEqual(await reads.read(discover(), () => session), { kind: 'workspaceDiscovery', requestId: id, workspaces: [] });
  }
});

test('discovery labels a granted Worker and never lists another or an archived one', async () => {
  const { session } = fixture();
  const workerId = '01900000-0000-7000-8000-000000000010';
  session.lease.history = { repoId: scope.repoId, workerId, revision: '0' };
  const worker = { workerId, repoId: scope.repoId, title: 'Synthetic worker', brief: '', path: '/Users/synthetic/worktree',
    workspaceId: workerId, conversationId: 'worker', state: 'ready' as 'ready' | 'archived',
    createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() };
  let rows = [worker];
  const targets: unknown[] = [];
  const reads = new ScopedComputerReads({ authority, now: () => 1000,
    config: () => assert.fail('Unexpected Settings read'), history: target => { targets.push(target); return { workers: rows }; } });
  const listed = async () => (await reads.read(discover(), () => session) as { workspaces: unknown[] }).workspaces;
  assert.deepEqual(await listed(), [{ repoId: scope.repoId, workerId, label: 'Synthetic worker', revision: '0' }]);
  worker.title = '   ';
  assert.deepEqual(await listed(), [{ repoId: scope.repoId, workerId, label: 'Worktree', revision: '0' }]);
  worker.title = 'x'.repeat(500);
  assert.equal(((await listed())[0] as { label: string }).label.length, 200);
  rows = [{ ...worker, workerId: '01900000-0000-7000-8000-000000000011' }];
  assert.deepEqual(await listed(), []);
  rows = [worker, { ...worker, workerId: '01900000-0000-7000-8000-000000000011' }];
  assert.deepEqual(await listed(), []);
  rows = [worker];
  worker.state = 'archived';
  assert.deepEqual(await listed(), []);
  // The history source only ever sees the lease's own scope.
  assert.ok(targets.every(target => JSON.stringify(target) === JSON.stringify(session.lease.history)));
});

test('discovery checks identity, compatibility and lease before and after reading', async () => {
  const cases: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.session.peer = { ...f.session.peer, deviceId: 'wrong' }; },
    f => { f.session.peer = { ...f.session.peer, protocol: 2 }; },
    f => { f.session.compatible = false; },
    f => f.expire(),
  ];
  for (const change of cases) {
    const f = fixture();
    change(f);
    await assert.rejects(f.reads.read(discover(), () => f.session), OfflineReadDenied);
    assert.equal(f.calls(), 0);
  }
  const f = fixture();
  await assert.rejects(f.reads.read(discover(), () => undefined), OfflineReadDenied);
  for (const during of [(s: OfflineReadSession) => { s.lease.id = 'replacement'; },
    (s: OfflineReadSession) => { s.lease.history = { ...s.lease.history!, revision: 'revision-2' }; },
    (s: OfflineReadSession) => { s.compatible = false; }]) {
    const g = fixture();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const reads = new ScopedComputerReads({ authority, now: () => 1000,
      config: () => assert.fail('Unexpected Settings read'), history: async () => { await held; return g.snapshot; } });
    const answer = assert.rejects(reads.read(discover(), () => g.session), OfflineReadDenied);
    during(g.session);
    release();
    await answer;
  }
});

test('discovery pages are bounded and carry no other input', async () => {
  const f = fixture();
  for (const page of [{ limit: 0 }, { limit: 21 }, { limit: 1.5 }, { after: '' }, { after: 'not a cursor' }, { path: '/' }, null])
    await assert.rejects(f.reads.read(discover(page), () => f.session), OfflineReadDenied);
  await assert.rejects(f.reads.read({ ...discover(), repoId: scope.repoId }, () => f.session), OfflineReadDenied);
  await assert.rejects(f.reads.read({ ...discover(), senderKind: 'agent' }, () => f.session), OfflineReadDenied);
  assert.equal(f.calls(), 0);
  assert.deepEqual(await f.reads.read(discover({ limit: 1, after: JSON.stringify([scope.repoId, '']) }), () => f.session),
    { kind: 'workspaceDiscovery', requestId: id, workspaces: [] });
  assert.deepEqual((await f.reads.read(discover({ limit: 1 }), () => f.session) as { workspaces: unknown[] }).workspaces.length, 1);
});

const workerId = '01900000-0000-7000-8000-0000000000aa';

function sameHost(overrides: Partial<OfflineReadSession['lease']> = {}) {
  const day = 24 * 60 * 60_000;
  const f = fixture();
  delete f.session.lease.history;
  Object.assign(f.session.lease, { conversations: true, expiresAt: 1000 + day }, overrides);
  const current = new Map<string, string>([['', 'revision-1'], [workerId, '0']]);
  const source = {
    list: () => [...current].map(([worker, revision]) =>
      ({ repoId: scope.repoId, ...(worker ? { workerId: worker } : {}), revision, label: worker ? 'Fixture worktree' : 'Main' })),
    find: (target: { repoId: string; workerId?: string }) => {
      const revision = target.repoId === scope.repoId ? current.get(target.workerId ?? '') : undefined;
      return revision === undefined ? undefined : { ...target, revision };
    },
  };
  let during: (() => void) | undefined;
  const reads = new ScopedComputerReads({ authority, now: () => 1000, maxLeaseMs: day, conversations: source,
    config: () => assert.fail('Unexpected Settings read'), history: target => {
      during?.();
      return target.workerId
        ? { workers: [{ workerId, repoId: target.repoId, title: 'Fixture worktree', state: 'ready' as const, conversationId: 'worker',
          brief: 'Fixture', workspaceId: 'worker', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }] }
        : { workers: [], checkout: { repoId: target.repoId, revision: target.revision, conversationId: 'checkout' } };
    } });
  return { f, current, reads, hold: (change: () => void) => { during = change; } };
}

const workerRequest = { id, kind: 'workspaces', command: { action: 'history', repoId: scope.repoId, workerId, revision: '0' } };

test('the same-Mac grant lists and reads every current conversation and checks each one again', async () => {
  const h = sameHost();
  const listed = await h.reads.read(discover(), () => h.f.session) as { workspaces: unknown[] };
  assert.equal(listed.workspaces.length, 2);
  await h.reads.read(request, () => h.f.session);
  await h.reads.read(workerRequest, () => h.f.session);
  h.current.set('', 'revision-2');
  await assert.rejects(h.reads.read(request, () => h.f.session), OfflineReadDenied);
  h.current.delete(workerId);
  await assert.rejects(h.reads.read(workerRequest, () => h.f.session), OfflineReadDenied);
  h.current.set(workerId, '0');
  h.hold(() => h.current.delete(workerId));
  await assert.rejects(h.reads.read(workerRequest, () => h.f.session), OfflineReadDenied);
});

test('a reader without the same-Mac source or limit, as paired LAN is, honours neither', async () => {
  const f = fixture();
  delete f.session.lease.history;
  f.session.lease.conversations = true;
  await assert.rejects(f.reads.read(request, () => f.session), OfflineReadDenied);
  assert.deepEqual((await f.reads.read(discover(), () => f.session) as { workspaces: unknown[] }).workspaces, []);
  f.session.lease.expiresAt = 1000 + PAIRED_LAN_LEASE_MS + 1;
  await assert.rejects(f.reads.read(discover(), () => f.session), OfflineReadDenied);
  assert.equal(f.calls(), 0);
});

test('a lease stamped slightly ahead is accepted only by a reader that allows for another clock', async () => {
  const f = fixture();
  f.session.lease.issuedAt += 5000;
  f.session.lease.expiresAt += 5000;
  await assert.rejects(f.reads.read(request, () => f.session), OfflineReadDenied);
  const tolerant = new ScopedComputerReads({ authority, now: () => 1000, clockSkewMs: 60_000,
    config: () => assert.fail('Unexpected Settings read'), history: () => f.snapshot });
  assert.equal((await tolerant.read(request, () => f.session)).kind, 'workspaces');
});
