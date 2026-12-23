import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { access, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { LaneQueue } from '../../apps/daemon/src/queue.js';
import { TurnLogStore } from '../../apps/daemon/src/turnLog.js';
import { WorkAdmission } from '../../apps/daemon/src/updates/admission.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { DurableTurnQueue } from '../../apps/daemon/src/room/turnQueue.js';
import { VerifiedCodeAdmission } from '../../apps/daemon/src/room/verifiedCodeAdmission.js';
import type { CodeWriteGrant, PairedCodeChannel } from '../../apps/daemon/src/room/codeWriteSessions.js';
import { RelayCodeController } from '../../apps/daemon/src/room/relayCodeController.js';
import { RoomRegistry } from '../../apps/api/src/room/registry.js';
import { RelayCodeControllerPublisher } from '../../apps/api/src/room/codeController.js';
import { RELAY_CODE_CONTROLLER_MS } from '../../packages/shared/src/relayCodeController.js';
import { deliverFrozenCode, freezeCodeSend, type CodeSendRoute, type FrozenCodeSend } from '../../packages/shared/src/verifiedCodeDelivery.js';
import { ConnectionSupervisor } from '../../packages/shared/src/connectionSupervisor.js';
import { CodeRequestSchema } from '../../packages/shared/src/schemas/harness.js';
import { FileDeliveryStore, isShellDelivery } from '../../apps/desktop/src/deliveryStore.js';
import { fileOutbox } from '../../apps/mobile/lib/outboxStorage.js';
import { makeMobileCodeRequest } from '../../apps/mobile/lib/roomClient.js';
import { recoverOrSendCode } from '../../apps/mobile/lib/savedCodeDelivery.js';
import { OutboxRejected, type OutboxItem } from '../../apps/mobile/lib/outbox.js';
import type { VerifiedCodeWriteProvider } from '../../packages/shared/src/clientCodeWrites.js';

let sequence = 0;
const fixtureId = () => `01900000-0000-7000-8000-${(++sequence).toString(16).padStart(12, '0')}`;
const digest = (wire: string) => createHash('sha256').update(wire).digest('hex');
const alice = { accountId: 'account', computerId: 'computer', protocol: 1, deviceId: 'desktop' };
const bob = { ...alice, deviceId: 'phone' };
const repoId = 'repo';
const unavailable = { state: 'unavailable' } as const;
const runtimeVersion = '0.18.0';
const routes = ['same-host', 'lan', 'relay'] as const;
const session = (peer: typeof alice) => `channel-${peer.deviceId}`;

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
  const openQueue = (logs: TurnLogStore, lanes: LaneQueue) => new DurableTurnQueue({
    dir: logs.queueDirectory(), logs, admission, lanes, sendRaw: () => {},
    async execute(request) {
      assert.equal(request.kind, 'code');
      starts.push(request.id);
      logs.append(request.id, { type: 'done', requestId: request.id, text: 'Fixture reply' });
    },
  });
  const queue = openQueue(logs, lanes);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    queue.stop();
    await lanes.drain();
    logs.close();
  };
  t.after(async () => {
    await close();
    rmSync(root, { recursive: true, force: true });
  });
  admission.resume();
  let clock = 1;
  const channels = new Map<string, PairedCodeChannel>();
  const grants = new Map<string, CodeWriteGrant>();
  const authority = {
    pairedChannel: (route: CodeSendRoute['kind'], id: string) => channels.get(`${route}:${id}`),
    writeGrant: (route: CodeSendRoute['kind'], id: string) => grants.get(`${route}:${id}`),
  };
  const pair = (peer: typeof alice, route: CodeSendRoute['kind'], expiresAt = 100) => {
    const channel = { route, peer, sessionId: session(peer), pairingGeneration: fixtureId(), runtimeVersion, expiresAt };
    channels.set(`${route}:${channel.sessionId}`, channel);
    return channel;
  };
  const authorize = (gate: VerifiedCodeAdmission, peer: typeof alice) => {
    for (const route of routes) {
      const key = `${route}:${session(peer)}`;
      const channel = channels.get(key) ?? pair(peer, route);
      grants.set(key, { ...channel, scope: 'code:write', controllerGeneration: gate.fence,
        worktrees: workers.map(workerId => ({ repoId, workerId })) });
    }
  };
  const deps = { now: () => clock, workspaces, logs, queue, admission,
    authority,
  } satisfies Omit<ConstructorParameters<typeof VerifiedCodeAdmission>[0], 'identity'>;
  const gate = new VerifiedCodeAdmission({ ...deps, identity: () => ({ ...alice, runtimeVersion }) });
  assert.ok(gate.assignController(gate.fence, alice.deviceId));
  authorize(gate, alice);
  const request = (workerId: string, peer = alice, changes: Record<string, unknown> = {}) => freezeCodeSend(peer, {
    id: fixtureId(), kind: 'code', prompt: 'Fixture prompt', repoId, workerId, stream: true, queue: true,
    expectedConversationRevision: '0', ...changes,
  }, digest);
  return { gate, deps, logs, workers, starts, channels, grants, pair, authorize, root, lanes, admission, request, close, openQueue,
    expire: () => { clock = 100; }, setTime: (time: number) => { clock = time; } };
}

test('relay ownership transfers and disconnects fence writes while a lost receipt reconciles through SQLite', async t => {
  const f = fixture(t, 1), [workerId] = f.workers;
  const first = { ...alice, deviceId: fixtureId() }, second = { ...bob, deviceId: fixtureId() };
  const receiver = new RelayCodeController(alice.computerId, alice.protocol, runtimeVersion, f.deps);
  const { gate } = receiver;
  const rooms = new RoomRegistry();
  const relay = new RelayCodeControllerPublisher(rooms, () => true, f.deps.now);
  const frames: unknown[] = [];
  const daemon = { send(data: string) { frames.push(JSON.parse(data)); receiver.accept(frames.at(-1)); }, close() {} };
  const left = { send() {}, close() {} }, right = { send() {}, close() {} };
  rooms.join(alice.accountId, 'daemon', daemon);
  for (const [socket, peer, installationId] of [[left, first, 'client-a'], [right, second, 'client-b']] as const) {
    rooms.join(alice.accountId, 'phone', socket, { deviceId: installationId, automaticControl: true });
    relay.registerAccess(socket, { deviceId: peer.deviceId, installationId });
  }
  const nonce = fixtureId();
  receiver.connected(nonce);
  relay.attach(alice.accountId, daemon, { computerId: alice.computerId, protocol: alice.protocol, nonce, version: runtimeVersion });
  assert.ok(rooms.activity(alice.accountId, left, 'input'));
  relay.publish(alice.accountId);
  const firstState = frames.at(-1), firstFence = gate.fence;
  const request = f.request(workerId!, first);
  assert.equal((await gate.send('relay', session(first), request, firstFence)).state, 'denied',
    'controller identity does not issue a write lease');
  f.pair(first, 'relay');
  assert.equal((await gate.send('relay', session(first), request, firstFence)).state, 'denied',
    'a live pairing alone does not authorize Code');
  f.authorize(gate, first);
  const retiredRoute = gate.route('relay', session(first));
  assert.equal((await retiredRoute.send(request)).state, 'receipt');
  relay.publish(alice.accountId, true);
  assert.equal(gate.fence, firstFence, 'renewing the same controller does not retire the fence');

  assert.ok(rooms.activity(alice.accountId, right, 'input'));
  relay.publish(alice.accountId);
  const secondState = frames.at(-1), secondFence = gate.fence;
  assert.notEqual(secondFence, firstFence);
  receiver.accept(firstState);
  assert.equal(gate.fence, secondFence);
  assert.equal((await gate.send('relay', session(first), f.request(workerId!, first), secondFence)).state, 'denied');
  assert.equal((await retiredRoute.receipt(request)).state, 'denied');
  f.authorize(gate, second);
  assert.ok(rooms.activity(alice.accountId, left, 'input'));
  relay.publish(alice.accountId);
  assert.equal((await gate.receipt('relay', session(first), request)).state, 'denied',
    'regaining control cannot revive the prior generation');
  f.authorize(gate, first);

  const recovered = await deliverFrozenCode(request, {
    current: () => ({ scope: first, repoId, workerId: workerId!, revision: '0' }),
    recovering: true,
    save: async () => assert.fail('the frozen request was already saved'),
    routes: [{ ...gate.route('relay', session(first)),
      send: async () => assert.fail('the accepted turn must not be resent') }],
  });
  assert.equal(recovered.state, 'receipt');
  assert.equal(recovered.value.requestDigest, request.digest);
  await f.lanes.drain();
  assert.deepEqual(f.starts, [request.id]);
  assert.equal(f.logs.read(request.id).frames.filter(frame => frame.type === 'accepted').length, 1);

  rooms.leave(alice.accountId, 'phone', left);
  relay.publish(alice.accountId);
  receiver.accept(secondState);
  assert.equal((await gate.receipt('relay', session(first), request)).state, 'denied');
  assert.equal((await gate.send('relay', session(second), f.request(workerId!, second), gate.fence)).state, 'denied');
  assert.ok(rooms.activity(alice.accountId, right, 'input'));
  relay.publish(alice.accountId);
  f.pair(second, 'relay', RELAY_CODE_CONTROLLER_MS * 2);
  f.authorize(gate, second);
  const secondRoute = gate.route('relay', session(second));
  const other = f.request(workerId!, second);
  assert.equal((await secondRoute.receipt(other)).state, 'receipt');
  f.setTime(1 + RELAY_CODE_CONTROLLER_MS);
  assert.equal((await secondRoute.send(other)).state, 'denied', 'controller expiry retires an otherwise live grant');
  receiver.connected(fixtureId());
  receiver.accept(frames.at(-1));
  assert.equal((await gate.receipt('relay', session(second), other)).state, 'denied');
});

test('injected routes share eight SQLite admissions and recover pre- and post-commit loss from the file outbox', async t => {
  const f = fixture(t, 8);
  const outbox = new FileDeliveryStore(f.root, { available: () => true, encrypt: async value => Buffer.from(value),
    decrypt: async buffer => buffer.toString('utf8') });
  const identity = JSON.stringify(alice);
  const latencies: number[] = [];
  await Promise.all(f.workers.map(async (worker, index) => {
    // Match Workbench's plain-text request before the Desktop outbox parses it.
    const desktopWire = CodeRequestSchema.parse({ id: fixtureId(), kind: 'code', stream: true,
      repoId, workerId: worker, mode: 'worktree', prompt: 'Fixture prompt', images: undefined,
      uploadedImages: undefined, files: undefined, uploadedFiles: undefined, imageOnly: false,
      replyTo: undefined, queue: true, expectedBranch: undefined, expectedConversationRevision: '0',
      afterRequestId: undefined });
    const frozen = freezeCodeSend(alice, desktopWire, digest);
    assert.equal(frozen.body, JSON.stringify(desktopWire));
    const current = () => ({ scope: alice, repoId, workerId: worker, revision: '0' });
    const attempt: string[] = [];
    const wrap = (kind: CodeSendRoute['kind']): CodeSendRoute => {
      const registered = f.gate.route(kind, session(alice));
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
          return registered.receipt(input);
        },
        async send(input) {
          assert.equal(input.body, frozen.body, 'every route gets the same frozen request');
          attempt.push(kind + ' send');
          if (kind === 'same-host' && index % 2 === 0) {
            link.retire();
            return unavailable;
          }
          const start = performance.now();
          const reply = await registered.send(input);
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
        request: desktopWire }) });
    assert.equal(saved.state, 'review', 'preserve uncertainty until a route verifies the receipt');
    const record = (await outbox.list(identity)).find(entry => entry.request.id === frozen.id);
    assert.ok(record && !isShellDelivery(record));
    assert.equal(JSON.stringify(record.request), frozen.body);
    const reloaded = freezeCodeSend(alice, record.request, digest);
    assert.deepEqual(reloaded, frozen);
    const result = await deliverFrozenCode(reloaded, { current, recovering: true, routes: routes.slice(1),
      save: async () => assert.fail('a retry must use the saved input') });
    assert.equal(result.state, 'receipt');
    assert.equal(result.value.state, 'accepted');
    assert.equal(result.value.requestDigest, digest(JSON.stringify(record.request)));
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

test('the mobile saved wire survives a lost acknowledgement with absent or empty attachment fields', async t => {
  const f = fixture(t, 2);
  const disk = fileOutbox(account => join(f.root, account + '.json'), {
    exists: path => access(path).then(() => true, () => false),
    read: path => readFile(path, 'utf8'), write: writeFile, move: rename, remove: path => rm(path, { force: true }),
  });
  for (const [index, workerId] of f.workers.entries()) {
    const text = 'Fixture prompt';
    const request = makeMobileCodeRequest({ id: fixtureId(), repoId, workerId, prompt: text,
      images: index === 0 ? undefined : [], revision: '0' });
    assert.equal(request.mode, undefined);
    for (const key of ['images', 'files', 'videos'] as const) {
      assert.deepEqual(request[key], index === 0 ? undefined : []);
    }
    const item = { id: request.id, key: `worker:${workerId}`, computerId: bob.computerId, repoId, text, createdAt: 0 };
    let initial: ReturnType<typeof f.gate.send> | undefined;
    assert.ok(f.gate.assignController(f.gate.fence, bob.deviceId));
    f.authorize(f.gate, bob);
    await recoverOrSendCode(item, request, '0', {
      assertCurrent() {},
      save: wire => disk.write(bob.accountId, [{ ...item, sent: { wire } }]),
      receipt: async () => assert.fail('the first send has no receipt yet'),
      send: wire => { initial = f.gate.send('lan', session(bob), freezeCodeSend(bob, wire, digest), f.gate.fence); },
      recover: () => assert.fail('the initial acknowledgement is lost'),
    });
    assert.equal((await initial)?.state, 'receipt');
    const [record] = await disk.read(bob.accountId);
    assert.ok(record?.sent?.wire);
    const body = JSON.stringify(CodeRequestSchema.parse(request));
    assert.equal(JSON.stringify(record.sent.wire), body);
    const recovered = await deliverFrozenCode(freezeCodeSend(bob, record.sent.wire, digest), {
      current: () => ({ scope: bob, repoId, workerId, revision: '0' }),
      recovering: true, save: async () => assert.fail('a retry must use the saved input'),
      routes: [{ kind: 'relay', receipt: input => {
        assert.equal(input.body, body);
        return f.gate.receipt('relay', session(bob), input);
      }, send: async () => assert.fail('an accepted request cannot be resent') }],
    });
    assert.equal(recovered.state, 'receipt');
    assert.equal(recovered.value.state, 'accepted');
    assert.equal(recovered.value.requestDigest, digest(body));
    assert.equal(f.logs.read(request.id).frames.filter(frame => frame.type === 'accepted').length, 1);
    await f.lanes.drain();
    assert.equal(f.starts.filter(id => id === request.id).length, 1);
  }
});

test('eight mobile saved deliveries reload one scope and reconcile through the durable queue', async t => {
  const f = fixture(t, 8);
  const disk = fileOutbox(account => join(f.root, account + '.json'), {
    exists: path => access(path).then(() => true, () => false),
    read: path => readFile(path, 'utf8'), write: writeFile, move: rename, remove: path => rm(path, { force: true }),
  });
  const drafts: OutboxItem[] = f.workers.map(workerId => ({
    id: fixtureId(), key: `worker:${workerId}`, computerId: alice.computerId, repoId, text: 'Saved mobile text',
    createdAt: 0, revision: '0',
  }));
  const requests = drafts.map((item, index) => makeMobileCodeRequest({
    id: item.id, repoId, workerId: f.workers[index], prompt: item.text, images: index % 2 ? [] : undefined, revision: '0',
  }));
  await disk.write(alice.accountId, drafts);

  const calls = new Map<string, string[]>();
  const latencies: number[] = [];
  let restarted = false;
  let writes = Promise.resolve();
  const provider: VerifiedCodeWriteProvider = {
    scope: () => alice,
    grant(kind, input) {
      const index = drafts.findIndex(item => item.id === input.id);
      const alternate = index % 4 < 2 ? 'lan' : 'relay';
      if (kind !== (restarted ? alternate : 'same-host')) return unavailable;
      const log = calls.get(input.id) ?? [];
      const registered = f.gate.route(kind, session(alice));
      calls.set(input.id, log);
      return { state: 'ready', scope: alice, generation: f.gate.fence, expiresAt: Date.now() + 30_000, route: {
        kind,
        async receipt(saved) {
          log.push(kind + ' receipt');
          return registered.receipt(saved);
        },
        async send(saved) {
          log.push(kind + ' send');
          await writes;
          const record = (await disk.read(alice.accountId)).find(item => item.id === saved.id);
          assert.deepEqual(record?.sent?.frozen, saved);
          assert.equal(JSON.stringify(record?.sent?.wire), saved.body);
          if (!restarted && index % 2 === 0) return unavailable;
          const start = performance.now();
          const result = await registered.send(saved);
          latencies.push(performance.now() - start);
          assert.equal(result.state, 'receipt');
          return restarted ? result : unavailable;
        },
      } };
    },
  };
  const unexpected = () => assert.fail('verified recovery must not use an ordinary relay write');
  const host = {
    assertCurrent() {}, receipt: unexpected, send: unexpected,
    verified: { target: () => alice, provider: () => provider },
  };
  await Promise.all(drafts.map((item, index) => assert.rejects(recoverOrSendCode(item, requests[index]!, '0', {
    ...host, recover: unexpected,
    save: (wire, frozen) => {
      writes = writes.then(async () => {
        const records = await disk.read(alice.accountId);
        await disk.write(alice.accountId, records.map(record => record.id === item.id ? { ...record, sent: { wire, frozen } } : record));
      });
      return writes;
    },
  }), OutboxRejected)));

  restarted = true;
  const reloaded = await disk.read(alice.accountId);
  const recovered: string[] = [];
  await Promise.all(reloaded.map((item, index) => recoverOrSendCode(item, requests[index]!, '0', {
    ...host, save: unexpected, recover: wire => { recovered.push(wire.id); },
  })));
  await f.lanes.drain();
  assert.deepEqual(recovered.toSorted(), drafts.map(item => item.id).toSorted());
  assert.deepEqual(f.starts.toSorted(), recovered.toSorted());
  for (const [index, item] of drafts.entries()) {
    const route = index % 4 < 2 ? 'lan' : 'relay';
    assert.deepEqual(calls.get(item.id), ['same-host send', route + ' receipt', ...(index % 2 ? [] : [route + ' send'])]);
    assert.equal(f.logs.read(item.id).frames.filter(frame => frame.type === 'accepted').length, 1);
  }
  assert.equal(latencies.length, 8);
  const sorted = latencies.toSorted((a, b) => a - b);
  t.diagnostic(JSON.stringify({ n: sorted.length, p50Ms: sorted[3], p95Ms: sorted[7],
    interval: 'mobile fixture adapter send to in-process SQLite receipt' }));
});

test('stale competitors, wrong sessions and unscoped operations cannot reach the durable queue', async t => {
  const f = fixture(t, 1), [worker] = f.workers;
  const a = f.request(worker!), b = f.request(worker!, bob);
  const previous = f.gate.fence;
  assert.equal((await f.gate.send('lan', session(bob), b, previous)).state, 'denied');
  assert.ok(f.gate.assignController(previous, bob.deviceId));
  f.authorize(f.gate, bob);
  assert.equal(f.gate.assignController(previous, alice.deviceId), false);
  const current = f.gate.fence;
  assert.equal((await f.gate.send('same-host', session(alice), a, previous)).state, 'denied');
  assert.equal((await f.gate.send('relay', session(bob), b, previous)).state, 'denied');
  assert.equal((await f.gate.send('relay', session(alice), b, current)).state, 'denied');
  for (const input of [
    f.request(worker!, bob, { expectedConversationRevision: 'old' }),
    f.request(worker!, bob, { imageOnly: true }),
    f.request(worker!, bob, { images: [{ mediaType: 'image/png', dataBase64: 'AA==' }] }),
    f.request(worker!, bob, { files: [{ name: 'fixture.txt', mediaType: 'text/plain', dataBase64: 'AA==' }] }),
    f.request(worker!, bob, { videos: [fixtureId()] }),
    f.request(worker!, bob, { uploadedImages: [fixtureId()] }),
    f.request(worker!, bob, { uploadedFiles: [fixtureId()] }),
    f.request(worker!, bob, { provider: 'codex' }),
    f.request(worker!, bob, { resume: 'fixture-session' }),
    f.request(worker!, { ...bob, accountId: 'wrong' }),
    f.request(worker!, { ...bob, computerId: 'wrong' }),
    f.request(worker!, { ...bob, protocol: 2 }),
    f.request(fixtureId(), bob),
    { ...b, body: JSON.stringify({ id: b.id, kind: 'permission' }) },
    { ...b, body: JSON.stringify({ id: b.id, kind: 'workspace-io', operation: { action: 'terminalWrite' } }) },
  ]) assert.equal((await f.gate.send('relay', session(bob), input, current)).state, 'denied');
  const key = `relay:${session(bob)}`;
  const trusted = f.grants.get(key)!;
  for (const changes of [
    { route: 'lan' }, { sessionId: session(alice) }, { controllerGeneration: previous },
    { pairingGeneration: 'old-pairing' }, { runtimeVersion: 'old-runtime' }, { scope: 'code:read' },
    { expiresAt: 1 }, { expiresAt: Infinity }, { worktrees: [] },
    { peer: alice }, { peer: { ...bob, accountId: 'wrong' } },
    { peer: { ...bob, computerId: 'wrong' } }, { peer: { ...bob, protocol: 2 } },
  ]) {
    f.grants.set(key, { ...trusted, ...changes } as CodeWriteGrant);
    assert.equal((await f.gate.send('relay', session(bob), b, current)).state, 'denied', JSON.stringify(changes));
    assert.equal((await f.gate.receipt('relay', session(bob), b)).state, 'denied');
  }
  f.grants.delete(key);
  assert.equal((await f.gate.send('relay', session(bob), b, current)).state, 'denied');
  f.grants.set(key, trusted);
  const paired = f.channels.get(key)!;
  f.channels.delete(key);
  assert.equal((await f.gate.receipt('relay', session(bob), b)).state, 'denied', 'closed channel');
  f.pair(bob, 'relay');
  assert.equal((await f.gate.send('relay', session(bob), b, current)).state, 'denied', 're-pair invalidates prior grant');
  f.channels.set(key, { ...paired, expiresAt: 1 });
  assert.equal((await f.gate.receipt('relay', session(bob), b)).state, 'denied', 'pairing expires independently');
  f.pair(bob, 'relay');
  f.authorize(f.gate, bob);
  await f.admission.pause();
  assert.equal((await f.gate.send('relay', session(bob), b, current)).state, 'denied');
  f.admission.resume();
  assert.equal(f.logs.runtime.command(b.id), undefined);
  assert.equal((await f.gate.send('relay', session(bob), b, current)).state, 'receipt');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [b.id]);
  f.expire();
  assert.equal((await f.gate.receipt('relay', session(bob), b)).state, 'denied');
});

test('same-host and LAN duplicates share one durable execution across a controller transfer', async t => {
  const f = fixture(t, 1), [worker] = f.workers;
  const request = f.request(worker!, alice, { mode: 'worktree', imageOnly: false });
  const oldFence = f.gate.fence;
  const pending = [
    f.gate.send('same-host', session(alice), request, oldFence),
    f.gate.send('lan', session(alice), request, oldFence),
  ];
  assert.ok(f.gate.assignController(oldFence, bob.deviceId));
  assert.equal((await f.gate.send('relay', session(alice), request, oldFence)).state, 'denied');
  const results = await Promise.all(pending);
  assert.deepEqual(results.map(result => result.state), ['review', 'review']);
  assert.equal((await f.gate.receipt('lan', session(alice), request)).state, 'denied');
  assert.ok(f.gate.assignController(f.gate.fence, alice.deviceId));
  f.authorize(f.gate, alice);
  const recovered = await f.gate.route('lan', session(alice)).receipt(request);
  assert.equal(recovered.state, 'receipt');
  assert.equal(recovered.value.state, 'accepted');
  assert.equal(recovered.value.requestDigest, request.digest);
  await f.lanes.drain();
  assert.equal(f.logs.read(request.id).frames.filter(frame => frame.type === 'accepted').length, 1);
  assert.deepEqual(f.starts, [request.id]);
});

test('a missing receipt cannot authorize a retry after its channel is revoked', async t => {
  const f = fixture(t, 1), [worker] = f.workers;
  const request = f.request(worker!);
  const route = f.gate.route('lan', session(alice));
  const result = await deliverFrozenCode(request, {
    current: () => ({ scope: alice, repoId, workerId: worker!, revision: '0' }),
    recovering: true, save: async () => assert.fail('recovery uses the saved request'),
    routes: [{
      ...route,
      async receipt(input) {
        const reply = await route.receipt(input);
        assert.equal(reply.state, 'receipt');
        assert.equal(reply.value.state, 'missing');
        f.channels.delete(`lan:${session(alice)}`);
        return reply;
      },
    }, {
      kind: 'relay',
      receipt: async () => assert.fail('a denial must not fall back'),
      send: async () => assert.fail('a denial must not fall back'),
    }],
  });
  assert.equal(result.state, 'denied');
  assert.equal(f.logs.runtime.command(request.id), undefined);
  assert.deepEqual(f.starts, []);
});

test('fresh authorization after a SQLite restart recovers committed and interrupted turns without replay', async t => {
  const f = fixture(t, 2);
  const complete = f.request(f.workers[0]!);
  const interrupted = f.request(f.workers[1]!);
  assert.equal((await f.gate.route('same-host', session(alice)).send(complete)).state, 'receipt');
  await f.lanes.drain();
  const request = JSON.parse(interrupted.body);
  f.logs.runtime.accept(request, { request, state: 'running' });
  await f.close();

  const logs = new TurnLogStore({ dir: join(f.root, 'turns') });
  const lanes = new LaneQueue(), queue = f.openQueue(logs, lanes);
  const workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: repoId, path: f.root }]);
  const gate = new VerifiedCodeAdmission({ ...f.deps, logs, queue, workspaces,
    identity: () => ({ ...alice, runtimeVersion }) });
  try {
    logs.reconcile(id => queue.owns(id));
    queue.wake();
    assert.ok(gate.assignController(gate.fence, alice.deviceId));
    assert.equal((await gate.route('relay', session(alice)).receipt(complete)).state, 'denied', 'old grant crossed restart');
    f.channels.clear();
    f.authorize(gate, alice);
    const relay = gate.route('relay', session(alice));
    for (const [input, state] of [[complete, 'receipt'], [interrupted, 'review']] as const) {
      const result = await deliverFrozenCode(input, {
        recovering: true,
        current: () => ({ scope: alice, repoId, workerId: input.workerId, revision: '0' }),
        save: async () => assert.fail('the original persisted body must be used'),
        routes: [{ ...relay, send: async () => assert.fail('committed and interrupted requests must not be resent') }],
      });
      assert.equal(result.state, state);
      if (result.state === 'receipt') assert.equal(result.value.requestDigest, complete.digest);
      assert.equal(logs.read(input.id).frames.filter(frame => frame.type === 'accepted').length, 1);
    }
    assert.equal(logs.runtime.terminal(interrupted.id)?.code, 'interrupted_unknown');
    await lanes.drain();
    assert.deepEqual(f.starts, [complete.id]);
  } finally {
    queue.stop();
    await lanes.drain();
    logs.close();
  }
});

test('eight scoped submissions over synthetic private loopback reach eight durable receipts', async t => {
  const f = fixture(t, 8);
  // The fixture supplies an authenticated channel. No request field selects it.
  const registered = f.gate.route('same-host', session(alice));
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const input: FrozenCodeSend = JSON.parse(Buffer.concat(chunks).toString());
      const reply = await registered.send(input);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(reply));
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const submissions = f.workers.map(worker => f.request(worker));
  const times = await Promise.all(submissions.map(async input => {
    const start = performance.now();
    const reply = await fetch(`http://127.0.0.1:${address.port}`, {
      method: 'POST', body: JSON.stringify(input), signal: AbortSignal.timeout(5_000),
    });
    assert.ok(reply.ok);
    const result = await reply.json();
    const elapsed = performance.now() - start;
    assert.equal(result.state, 'receipt');
    assert.equal(result.value.state, 'accepted');
    assert.equal(result.value.requestDigest, input.digest);
    assert.equal(f.logs.read(input.id).frames.filter(frame => frame.type === 'accepted').length, 1);
    return elapsed;
  }));
  await f.lanes.drain();
  assert.deepEqual(f.starts.toSorted(), submissions.map(input => input.id).toSorted());
  const sorted = times.toSorted((a, b) => a - b);
  t.diagnostic(JSON.stringify({ n: sorted.length, p50Ms: sorted[3], p95Ms: sorted[7],
    interval: 'synthetic private HTTP loopback submit to parsed durable receipt' }));
});

test('an interrupted execution remains for review and a different body cannot reconcile against its receipt', async t => {
  const f = fixture(t, 1), input = f.request(f.workers[0]!);
  await f.admission.pause();
  f.logs.runtime.accept(JSON.parse(input.body), { request: JSON.parse(input.body), state: 'running' });
  f.logs.append(input.id, { type: 'error', requestId: input.id, code: 'interrupted_unknown', message: 'Interrupted fixture' });
  assert.equal((await f.gate.receipt('lan', session(alice), input)).state, 'review');
  assert.deepEqual(f.starts, []);
  f.admission.resume();
  const ordinary = f.request(f.workers[0]!);
  assert.equal((await f.gate.send('same-host', session(alice), ordinary, f.gate.fence)).state, 'receipt');
  const changed = freezeCodeSend(alice, { ...JSON.parse(ordinary.body), prompt: 'Replacement' }, digest);
  assert.equal((await deliverFrozenCode(changed, {
    recovering: true, current: () => ({ scope: alice, repoId, workerId: changed.workerId, revision: '0' }),
    save: async () => assert.fail(), routes: [{
      kind: 'relay', receipt: (item: FrozenCodeSend) => f.gate.receipt('relay', session(alice), item),
      send: async () => assert.fail('a conflicting digest cannot send'),
    }],
  })).state, 'review');
  await f.lanes.drain();
  assert.deepEqual(f.starts, [ordinary.id]);
});
