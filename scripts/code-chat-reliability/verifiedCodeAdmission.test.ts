import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaneQueue } from '../../apps/daemon/src/queue.js';
import { TurnLogStore } from '../../apps/daemon/src/turnLog.js';
import { WorkAdmission } from '../../apps/daemon/src/updates/admission.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { DurableTurnQueue } from '../../apps/daemon/src/room/turnQueue.js';
import { VerifiedCodeAdmission, type VerifiedCodeSession } from '../../apps/daemon/src/room/verifiedCodeAdmission.js';
import { deliverFrozenCode, freezeCodeSend, type CodeSendRoute, type FrozenCodeSend } from '../../packages/shared/src/verifiedCodeDelivery.js';
import { ConnectionSupervisor } from '../../packages/shared/src/connectionSupervisor.js';
import { FileDeliveryStore, isShellDelivery } from '../../apps/desktop/src/deliveryStore.js';

let sequence = 0;
const fixtureId = () => `01900000-0000-7000-8000-${(++sequence).toString(16).padStart(12, '0')}`;
const digest = (wire: string) => createHash('sha256').update(wire).digest('hex');
const alice = { accountId: 'account', computerId: 'computer', protocol: 1, deviceId: 'desktop' };
const bob = { ...alice, deviceId: 'phone' };
const repoId = 'repo';
const unavailable = { state: 'unavailable' } as const;

function fixture(t: TestContext, count: number) {
  const root = mkdtempSync(join(tmpdir(), 'verified-code-admission-'));
  mkdirSync(join(root, '.git'));
  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  const workers = Array.from({ length: count }, () => fixtureId());
  for (const workerId of workers) {
    const path = join(root, workerId);
    mkdirSync(path);
    logs.runtime.set('workers', workerId, { workerId, repoId, path, title: 'Fixture', state: 'ready',
      workspaceId: workerId, conversationId: workerId, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() });
  }
  const workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: repoId, path: root }]);
  const admission = new WorkAdmission(), lanes = new LaneQueue();
  const starts: string[] = [];
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, admission, lanes, sendRaw: () => {},
    async execute(request) {
      assert.equal(request.kind, 'code');
      starts.push(request.id);
      logs.append(request.id, { type: 'done', requestId: request.id, text: 'Fixture reply' });
    },
  });
  t.after(async () => {
    queue.stop();
    await lanes.drain();
    logs.runtime.close();
    rmSync(root, { recursive: true, force: true });
  });
  admission.resume();
  let clock = 1;
  const sessions = new Map<string, VerifiedCodeSession>();
  for (const peer of [alice, bob]) {
    for (const route of ['same-host', 'lan', 'relay']) sessions.set(`${route}:${peer.deviceId}`, {
      peer, expiresAt: 100, compatible: true, codeWrite: true, worktrees: workers.map(workerId => ({ repoId, workerId })),
    });
  }
  const gate = new VerifiedCodeAdmission({ identity: () => alice, now: () => clock, workspaces, logs, queue, admission,
    session: (route, sessionId) => sessions.get(`${route}:${sessionId}`),
  });
  assert.ok(gate.assignController(gate.fence, alice.deviceId));
  const request = (workerId: string, peer = alice, changes: Record<string, unknown> = {}) => freezeCodeSend(peer, {
    id: fixtureId(), kind: 'code', prompt: 'Fixture prompt', repoId, workerId, stream: true, queue: true,
    expectedConversationRevision: '0', ...changes,
  }, digest);
  return { gate, logs, workers, starts, sessions, root, lanes, admission, request, expire: () => { clock = 100; } };
}

test('injected routes share eight SQLite admissions and recover pre- and post-commit loss from the file outbox', async t => {
  const f = fixture(t, 8);
  const outbox = new FileDeliveryStore(f.root, { available: () => true, encrypt: async value => Buffer.from(value),
    decrypt: async buffer => buffer.toString('utf8') });
  const identity = JSON.stringify(alice);
  const latencies: number[] = [];
  await Promise.all(f.workers.map(async (worker, index) => {
    const frozen = f.request(worker), fence = f.gate.fence;
    const current = () => ({ scope: alice, repoId, workerId: worker, revision: '0' });
    const attempt: string[] = [];
    const wrap = (kind: CodeSendRoute['kind']): CodeSendRoute => {
      const link = new ConnectionSupervisor(() => 30);
      const epoch = link.begin()!;
      assert.ok(link.opened(epoch));
      return {
        kind,
        async receipt(input) {
          assert.equal(input.body, frozen.body);
          attempt.push(kind + ' receipt');
          if (kind === 'lan' && index % 4 < 2) link.retire();
          if (!link.current(epoch)) return unavailable;
          return f.gate.receipt(kind, alice.deviceId, input);
        },
        async send(input) {
          assert.equal(input.body, frozen.body, 'every route gets the same frozen request');
          attempt.push(kind + ' send');
          if (kind === 'same-host' && index % 2 === 0) {
            link.retire();
            return unavailable;
          }
          const start = performance.now();
          const reply = await f.gate.send(kind, alice.deviceId, input, fence);
          assert.equal(reply.state, 'receipt');
          latencies.push(performance.now() - start);
          if (kind === 'same-host') link.retire();
          return link.current(epoch) ? reply : unavailable;
        },
      };
    };
    const routes = [wrap('same-host'), wrap('lan'), wrap('relay')];
    const saved = await deliverFrozenCode(frozen, { current, recovering: false, routes: routes.slice(0, 1),
      save: async input => outbox.put({ identity, revision: input.revision, workspaceId: input.workerId,
        request: JSON.parse(input.body) }) });
    assert.equal(saved.state, 'review', 'preserve uncertainty until a route verifies the receipt');
    const record = (await outbox.list(identity)).find(entry => entry.request.id === frozen.id);
    assert.ok(record && !isShellDelivery(record));
    const reloaded = freezeCodeSend(alice, record.request, digest);
    assert.deepEqual(reloaded, frozen);
    const result = await deliverFrozenCode(reloaded, { current, recovering: true, routes: routes.slice(1),
      save: async () => assert.fail('a retry must use the saved input') });
    assert.equal(result.state, 'receipt');
    assert.equal(result.value.state, 'accepted');
    const retryRoute = index % 4 < 2 ? 'relay' : 'lan';
    assert.deepEqual(attempt, ['same-host send', 'lan receipt', ...(retryRoute === 'relay' ? ['relay receipt'] : []),
      ...(index % 2 === 0 ? [retryRoute + ' send'] : [])]);
    await outbox.remove(identity, frozen.id);
    assert.equal(f.logs.read(frozen.id).frames.filter(frame => frame.type === 'accepted').length, 1);
  }));
  await f.lanes.drain();
  assert.equal(f.starts.length, 8);
  assert.equal(new Set(f.starts).size, 8);
  assert.deepEqual(await outbox.list(identity), []);
  assert.equal(latencies.length, 8);
  const sorted = latencies.toSorted((a, b) => a - b);
  t.diagnostic(JSON.stringify({ n: sorted.length, p50Ms: sorted[3], p95Ms: sorted[7], interval: 'in-process gate send to durable receipt' }));
});

test('stale competitors, wrong sessions and unscoped operations cannot reach the durable queue', async t => {
  const f = fixture(t, 1), [worker] = f.workers;
  const a = f.request(worker!), b = f.request(worker!, bob);
  const previous = f.gate.fence;
  assert.equal((await f.gate.send('lan', bob.deviceId, b, previous)).state, 'denied');
  assert.ok(f.gate.assignController(previous, bob.deviceId));
  assert.equal(f.gate.assignController(previous, alice.deviceId), false);
  const current = f.gate.fence;
  assert.equal((await f.gate.send('same-host', alice.deviceId, a, previous)).state, 'denied');
  assert.equal((await f.gate.send('relay', bob.deviceId, b, previous)).state, 'denied');
  assert.equal((await f.gate.send('relay', alice.deviceId, b, current)).state, 'denied');
  for (const input of [
    f.request(worker!, bob, { expectedConversationRevision: 'old' }),
    f.request(worker!, { ...bob, accountId: 'wrong' }),
    f.request(worker!, { ...bob, computerId: 'wrong' }),
    f.request(worker!, { ...bob, protocol: 2 }),
    f.request(fixtureId(), bob),
    { ...b, body: JSON.stringify({ id: b.id, kind: 'permission' }) },
    { ...b, body: JSON.stringify({ id: b.id, kind: 'workspace-io', operation: { action: 'terminalWrite' } }) },
  ]) assert.equal((await f.gate.send('relay', bob.deviceId, input, current)).state, 'denied');
  const trusted = f.sessions.get('relay:phone')!;
  f.sessions.set('relay:phone', { ...trusted, compatible: false });
  assert.equal((await f.gate.send('relay', bob.deviceId, b, current)).state, 'denied');
  f.sessions.set('relay:phone', { ...trusted, codeWrite: false });
  assert.equal((await f.gate.send('relay', bob.deviceId, b, current)).state, 'denied');
  f.sessions.delete('relay:phone');
  assert.equal((await f.gate.send('relay', bob.deviceId, b, current)).state, 'denied');
  f.sessions.set('relay:phone', trusted);
  await f.admission.pause();
  assert.equal((await f.gate.send('relay', bob.deviceId, b, current)).state, 'denied');
  f.admission.resume();
  assert.equal(f.logs.runtime.command(b.id), undefined);
  assert.equal((await f.gate.send('relay', bob.deviceId, b, current)).state, 'receipt');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [b.id]);
  f.expire();
  assert.equal((await f.gate.receipt('relay', bob.deviceId, b)).state, 'denied');
});

test('an interrupted execution remains for review and a different body cannot reconcile against its receipt', async t => {
  const f = fixture(t, 1), input = f.request(f.workers[0]!);
  await f.admission.pause();
  f.logs.runtime.accept(JSON.parse(input.body), { request: JSON.parse(input.body), state: 'running' });
  f.logs.append(input.id, { type: 'error', requestId: input.id, code: 'interrupted_unknown', message: 'Interrupted fixture' });
  assert.equal((await f.gate.receipt('lan', alice.deviceId, input)).state, 'review');
  assert.deepEqual(f.starts, []);
  f.admission.resume();
  const ordinary = f.request(f.workers[0]!);
  assert.equal((await f.gate.send('same-host', alice.deviceId, ordinary, f.gate.fence)).state, 'receipt');
  const changed = freezeCodeSend(alice, { ...JSON.parse(ordinary.body), prompt: 'Replacement' }, digest);
  assert.equal((await deliverFrozenCode(changed, {
    recovering: true, current: () => ({ scope: alice, repoId, workerId: changed.workerId, revision: '0' }),
    save: async () => assert.fail(), routes: [{
      kind: 'relay', receipt: (item: FrozenCodeSend) => f.gate.receipt('relay', alice.deviceId, item),
      send: async () => assert.fail('a conflicting digest cannot send'),
    }],
  })).state, 'review');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [ordinary.id]);
});
