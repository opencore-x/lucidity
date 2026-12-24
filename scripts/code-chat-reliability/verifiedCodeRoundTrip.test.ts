import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { scopedCodeOutput } from '../../apps/daemon/src/scopedCodeOutput.js';
import { LaneQueue } from '../../apps/daemon/src/queue.js';
import { TurnLogStore } from '../../apps/daemon/src/turnLog.js';
import { WorkAdmission } from '../../apps/daemon/src/updates/admission.js';
import { WorkspaceRegistry } from '../../apps/daemon/src/coding/workspaceRegistry.js';
import { DurableTurnQueue } from '../../apps/daemon/src/room/turnQueue.js';
import { VerifiedCodeAdmission } from '../../apps/daemon/src/room/verifiedCodeAdmission.js';
import type { CodeWriteGrant, PairedCodeChannel } from '../../apps/daemon/src/room/codeWriteSessions.js';
import { FileDeliveryStore, isShellDelivery } from '../../apps/desktop/src/deliveryStore.js';
import { watchDesktopCodeOutput } from '../../apps/desktop/src/scopedCodeOutput.js';
import { pullMobileCodeOutput } from '../../apps/mobile/lib/scopedCodeOutput.js';
import { FrozenCodeSendSchema, verifiedCodeRoutes, type VerifiedCodeWriteProvider } from '../../packages/shared/src/clientCodeWrites.js';
import { CodeOutputPullSchema, isCodeOutputTerminal, type CodeOutputEvent, type CodeOutputPage, type CodeOutputReply, type CodeOutputSession } from '../../packages/shared/src/codeOutput.js';
import type { CodeOutputRoute } from '../../packages/shared/src/codeOutputWatch.js';
import { CodeRequestSchema } from '../../packages/shared/src/schemas/harness.js';
import { deliverFrozenCode, freezeCodeSend, type CodeSendRoute, type FrozenCodeSend } from '../../packages/shared/src/verifiedCodeDelivery.js';

const peer = { accountId: 'fixture-account', computerId: 'fixture-computer', deviceId: 'fixture-controller', protocol: 1 };
const repoId = 'fixture/repository';
const runtimeVersion = '0.18.0';
const unavailable = { state: 'unavailable' } as const;
const digest = (body: string) => createHash('sha256').update(body).digest('hex');
const id = (number: number) => `01900000-0000-7000-8000-${String(number).padStart(12, '0')}`;

function latch() {
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  return { open, ready };
}

/** Test-only registration supplies transport identity out of band. The body
 * supplies the requested scope, which the real adapters independently check. */
async function loopback(t: TestContext) {
  type Handler<Reply> = (value: unknown, disconnected: AbortSignal) => Promise<Reply | undefined>;
  const handlers = new Map<string, Handler<unknown>>();
  const server = createServer(async (req, res) => {
    const handle = req.method === 'POST' && handlers.get(req.url ?? '');
    if (!handle) { res.writeHead(404).end(); return; }
    const closed = new AbortController();
    res.once('close', () => closed.abort());
    try {
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 256_000) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const reply = await handle(JSON.parse(Buffer.concat(chunks).toString()), closed.signal);
      if (reply === undefined) res.destroy();
      else res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply));
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    bind<Reply>(handle: Handler<Reply>) {
      const path = '/fixture/' + randomUUID();
      handlers.set(path, handle);
      return async (value: unknown, signal = t.signal) => {
        const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
          method: 'POST', body: JSON.stringify(value),
          signal: AbortSignal.any([signal, t.signal, AbortSignal.timeout(5_000)]),
        });
        assert.ok(response.ok, `fixture HTTP status ${response.status}`);
        return response.json() as Promise<Reply>;
      };
    },
  };
}

test('eight verified Code turns survive lost acknowledgements and independently authorized output reconnects', { timeout: 15_000 }, async t => {
  const transport = await loopback(t);
  const root = mkdtempSync(join(tmpdir(), 'verified-code-round-trip-'));
  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  const lanes = new LaneQueue();
  const admission = new WorkAdmission();
  const workers = Array.from({ length: 8 }, (_, index) => {
    const workerId = id(index + 1), path = join(root, workerId);
    mkdirSync(path);
    logs.runtime.set('workers', workerId, { workerId, repoId, path, title: 'Fixture', state: 'ready',
      workspaceId: workerId, conversationId: workerId, createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() });
    return { repoId, workerId };
  });
  mkdirSync(join(root, '.git'));
  const workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: repoId, path: root }]);
  const request = (workerId: string, requestId: string) => freezeCodeSend(peer, {
    id: requestId, kind: 'code', prompt: 'Fixture-only private prompt', repoId,
    workerId, stream: true, queue: true, expectedConversationRevision: '0',
  }, digest);
  const attempts = workers.map(({ workerId }, index) => ({
    input: request(workerId, id(index + 100)),
    starts: 0, submitted: 0, accepted: 0, firstDelta: 0, firstDeltaSeq: 0, resumed: 0,
    readerWaiting: latch(), finish: latch(), cancelled: new AbortController(),
    output: [] as { event: CodeOutputEvent; seq: number }[],
  }));
  const find = (requestId: string) => {
    const turn = attempts.find(item => item.input.id === requestId);
    assert.ok(turn, 'only a registered fixture turn can reach the queue');
    return turn;
  };
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, admission, lanes,
    sendRaw(frame) {
      const event = frame as { type: string; requestId: string };
      if (event.type === 'accepted') find(event.requestId).accepted = performance.now();
    },
    async execute(command) {
      const run = find(command.id);
      run.starts++;
      logs.append(command.id, { type: 'approval_request', requestId: command.id, id: id(900), toolName: 'Fixture-only private approval' });
      run.firstDeltaSeq = logs.append(command.id, { type: 'delta', requestId: command.id, text: 'First saved delta' }).seq;
      run.firstDelta = performance.now();
      await run.finish.ready;
      if (run.cancelled.signal.aborted) {
        logs.append(command.id, { type: 'cancelled', requestId: command.id });
      } else {
        logs.append(command.id, { type: 'delta', requestId: command.id, text: 'Recovered delta' });
        logs.append(command.id, { type: 'done', requestId: command.id, text: 'Complete', sessionId: 'Fixture-only private session' });
      }
    },
  });
  t.after(async () => {
    for (const run of attempts) run.finish.open();
    queue.stop();
    await lanes.drain();
    logs.close();
    rmSync(root, { recursive: true, force: true });
  });
  admission.resume();

  const channels = new Map<string, PairedCodeChannel>();
  const grants = new Map<string, CodeWriteGrant>();
  const gate = new VerifiedCodeAdmission({ identity: () => ({ ...peer, runtimeVersion }), admission, logs, workspaces, queue,
    authority: { pairedChannel: (kind, channel) => channels.get(`${kind}:${channel}`),
      writeGrant: (kind, channel) => grants.get(`${kind}:${channel}`) },
  });
  assert.ok(gate.assignController(gate.fence, peer.deviceId));
  const writeTrace: { op: 'send' | 'receipt'; kind: CodeSendRoute['kind']; input: FrozenCodeSend }[] = [];
  const lost = new Set<string>();
  const expiry = Date.now() + 60_000;
  const writer = (kind: 'same-host' | 'lan'): CodeSendRoute => {
    const sessionId = randomUUID();
    const key = `${kind}:${sessionId}`;
    const channel = { route: kind, sessionId, pairingGeneration: randomUUID(), peer, runtimeVersion, expiresAt: expiry };
    channels.set(key, channel);
    grants.set(key, { ...channel, scope: 'code:write', controllerGeneration: gate.fence, worktrees: workers });
    const verified = gate.route(kind, sessionId);
    const bind = (op: 'send' | 'receipt') => transport.bind(async raw => {
      const input = FrozenCodeSendSchema.parse(raw);
      writeTrace.push({ op, kind, input });
      const reply = await verified[op](input);
      if (kind !== 'same-host' || op !== 'send') return reply;
      assert.equal(reply.state, 'receipt');
      assert.equal(reply.value.state, 'accepted');
      lost.add(input.id);
      // Drop the HTTP acknowledgement after the actual durable receipt exists.
    });
    const send = bind('send'), receipt = bind('receipt');
    return { kind, receipt, async send(input) {
      try { return await send(input); }
      catch (error) {
        if (error instanceof TypeError && lost.has(input.id)) return unavailable;
        throw error;
      }
    } };
  };
  const primary = writer('same-host'), secondary = writer('lan');
  const generation = gate.fence;
  let available: readonly CodeSendRoute[] = [primary];
  const provider: VerifiedCodeWriteProvider = { scope: () => peer, grant(kind) {
    const route = available.find(candidate => candidate.kind === kind);
    return route ? { state: 'ready', scope: peer, expiresAt: expiry, generation, route } : unavailable;
  } };
  const disk = () => new FileDeliveryStore(root, {
    available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async value => value.toString(),
  });
  const identity = JSON.stringify([peer.accountId, peer.computerId]);
  const outbox = disk();
  await Promise.all(attempts.map(async run => {
    run.submitted = performance.now();
    const result = await deliverFrozenCode(run.input, { recovering: false, current: () => run.input,
      save: frozen => outbox.put({ identity, workspaceId: frozen.workerId, revision: frozen.revision, frozen,
        request: CodeRequestSchema.parse(JSON.parse(frozen.body)) }),
      routes: verifiedCodeRoutes(provider),
    });
    assert.equal(result.state, 'review');
  }));
  assert.equal(lost.size, 8);
  available = [secondary];
  const reopened = disk();
  const saved = await reopened.list(identity);
  assert.equal(saved.length, 8);
  await Promise.all(saved.map(async item => {
    assert.ok(!isShellDelivery(item) && item.frozen);
    const input = item.frozen;
    assert.deepEqual(input, find(input.id).input);
    const result = await deliverFrozenCode(input, { recovering: true, current: () => input,
      save: async () => assert.fail('recovery must reuse the saved outbox record'), routes: verifiedCodeRoutes(provider),
    });
    assert.equal(result.state, 'receipt');
    assert.equal(result.value.state, 'accepted');
    assert.equal(result.value.requestDigest, input.digest);
    await reopened.remove(identity, input.id);
  }));
  assert.deepEqual(await reopened.list(identity), []);
  for (const run of attempts) {
    assert.equal(run.starts, 1, 'all eight providers started while blocked on the fixture barrier');
    assert.deepEqual(writeTrace.filter(call => call.input.id === run.input.id),
      [{ op: 'send', kind: 'same-host', input: run.input }, { op: 'receipt', kind: 'lan', input: run.input }]);
  }

  const read = (enabled?: boolean) => scopedCodeOutput({ enabled, store: logs.runtime, revision: scope => {
    if (scope.workspace.kind !== 'worker') return;
    return workspaces.editorWorkspace({ repoId: scope.repoId, workerId: scope.workspace.workerId }).revision;
  } });
  const pull = read(true);
  const primaryLink = new AbortController(), alternateLink = new AbortController();
  const receiveGrant = new AbortController();
  t.after(() => { primaryLink.abort(); alternateLink.abort(); receiveGrant.abort(); });
  const outputGeneration = randomUUID();
  let stale: CodeOutputPage | undefined;
  const readers = attempts.map((run, index) => {
    const session: CodeOutputSession = {
      permission: 'code-output',
      scope: { accountId: peer.accountId, deviceId: peer.deviceId, computerId: peer.computerId, generation: outputGeneration,
        repoId, workspace: { kind: 'worker', workerId: run.input.workerId }, revision: run.input.revision, requestId: run.input.id },
      expiresAt: expiry, signal: receiveGrant.signal,
    };
    const options = (sinceSeq = 0) => ({
      enabled: true, session, sinceSeq, current: () => true,
      routes: () => routes,
    });
    const deliver = (event: CodeOutputEvent, seq: number) => {
      assert.equal(event.requestId, run.input.id);
      assert.ok(seq > (run.output.at(-1)?.seq ?? 0));
      run.output.push({ event, seq });
      if (primaryLink.signal.aborted && (event.type === 'delta' || isCodeOutputTerminal(event)) && run.resumed === 0)
        run.resumed = performance.now();
    };
    const route = (link: AbortController, alternate: boolean): CodeOutputRoute => ({
      disconnected: link.signal,
      pull: transport.bind(async (raw, disconnected) => {
        const input = CodeOutputPullSchema.parse(raw);
        if (alternate && run.resumed === 0) {
          assert.equal(input.sinceSeq, run.firstDeltaSeq);
          if (index === 0) run.cancelled.abort();
          run.finish.open();
        } else if (!alternate && input.sinceSeq === run.firstDeltaSeq) run.readerWaiting.open();
        const page = await pull(input, { session: () => session, disconnected: AbortSignal.any([link.signal, disconnected]) });
        if (index === 0 && !alternate && page.state === 'ready' && page.frames.length && !stale) stale = page;
        return page;
      }),
    });
    const routes = [route(primaryLink, false), route(alternateLink, true)];
    const watch = (sinceSeq = 0) => index % 2
      ? pullMobileCodeOutput(options(sinceSeq), deliver)!
      : watchDesktopCodeOutput(options(sinceSeq), (frame) => {
        const { seq, ...event } = frame;
        assert.ok(typeof seq === 'number');
        deliver(event as CodeOutputEvent, seq);
      })!;
    return { session, watch, run };
  });
  const first = readers[0]!;
  const probe = { scope: first.session.scope, sinceSeq: 0 };
  assert.equal((await read()(probe, { disconnected: t.signal, session: () => first.session })).state, 'unavailable');
  assert.equal((await pull(probe, { disconnected: t.signal, session: () => undefined })).state, 'denied');
  assert.equal((await gate.route('same-host', outputGeneration).receipt(first.run.input)).state, 'denied');

  available = [primary, secondary];
  const originalGrant = [...grants.values()].find(grant => grant.route === 'same-host')!;
  const grantKey = `same-host:${originalGrant.sessionId}`;
  grants.set(grantKey, { ...originalGrant, expiresAt: Date.now() - 1 });
  const reconcile = () => deliverFrozenCode(first.run.input, { recovering: true, current: () => first.run.input,
    save: async () => assert.fail('a blocked recovery must not persist a replacement'), routes: verifiedCodeRoutes(provider),
  });
  assert.equal((await reconcile()).state, 'denied', 'a stale client view cannot renew expired daemon write authority');
  grants.set(grantKey, originalGrant);
  assert.ok(gate.assignController(gate.fence, 'fixture-replacement-controller'));
  assert.equal((await reconcile()).state, 'denied', 'the old controller cannot reconcile across routes');
  assert.equal(writeTrace.length, 18);
  assert.ok(writeTrace.slice(-2).every(call => call.kind === 'same-host' && call.op === 'receipt'));

  const watches = readers.map(reader => reader.watch());
  const completions = watches.map(watch => watch.resume());
  watches.forEach(watch => t.after(() => watch.close()));
  await Promise.all(attempts.map(run => run.readerWaiting.ready));
  assert.ok(attempts.every(run => run.output.some(({ event }) => event.type === 'delta')));
  const cancelledWatch = watches[0]!;
  const cursor = cancelledWatch.sinceSeq;
  cancelledWatch.close();
  assert.deepEqual(await completions[0], { state: 'stopped', sinceSeq: cursor });
  const reconnectAt = performance.now();
  primaryLink.abort();
  const replacement = first.watch(cursor);
  t.after(() => replacement.close());
  completions[0] = replacement.resume();
  const final = await Promise.all(completions);
  await lanes.drain();
  for (const [index, run] of attempts.entries()) {
    const savedFrames = logs.read(run.input.id).frames;
    assert.deepEqual(final[index], { state: 'complete', sinceSeq: savedFrames.at(-1)!.seq });
    assert.equal(run.starts, 1);
    assert.equal(savedFrames.filter(frame => frame.type === 'accepted').length, 1);
    assert.equal(savedFrames.filter(frame => ['done', 'cancelled', 'error'].includes(String(frame.type))).length, 1);
    assert.deepEqual(run.output.filter(({ event }) => isCodeOutputTerminal(event)).map(({ event }) => event.type),
      [index === 0 ? 'cancelled' : 'done']);
    assert.deepEqual(run.output.flatMap(({ event }) => event.type === 'delta' ? [event.text] : []),
      index === 0 ? ['First saved delta'] : ['First saved delta', 'Recovered delta']);
    assert.doesNotMatch(JSON.stringify(run.output), /Fixture-only private/);
    assert.ok(run.accepted >= run.submitted && run.firstDelta >= run.accepted && run.resumed >= reconnectAt);
  }

  assert.ok(stale);
  const stalePage = stale;
  const renewed = { ...first.session, scope: { ...first.session.scope, generation: randomUUID() } };
  for (const fault of ['stale-page', 'expired-session'] as const) {
    const handler = transport.bind<CodeOutputReply>((raw, disconnected) => fault === 'stale-page' ? Promise.resolve(stalePage) :
      pull(raw, { disconnected, session: () => ({ ...renewed, expiresAt: Date.now() - 1 }) }));
    let primaryCalls = 0, laterCalls = 0, deliveries = 0;
    const replies: CodeOutputReply[] = [];
    const primary: CodeOutputRoute = {
      disconnected: alternateLink.signal,
      async pull(request, signal) {
        primaryCalls++;
        const reply = await handler(request, signal);
        replies.push(reply);
        return reply;
      },
    };
    const later: CodeOutputRoute = {
      disconnected: alternateLink.signal,
      async pull() {
        laterCalls++;
        return unavailable;
      },
    };
    const denied = pullMobileCodeOutput({ enabled: true, session: renewed, sinceSeq: 0, current: () => true,
      routes: () => [primary, later],
    }, () => { deliveries++; })!;
    const result = await denied.resume();
    assert.equal(primaryCalls, 1, `${fault}: primary pulls`);
    assert.deepEqual(replies, [fault === 'stale-page' ? stalePage : { state: 'denied' }], `${fault}: successful HTTP replies`);
    assert.equal(laterCalls, 0, `${fault}: later route pulls`);
    assert.equal(deliveries, 0, `${fault}: delivered events`);
    assert.deepEqual(result, { state: 'denied', sinceSeq: 0 }, fault);
    assert.equal(denied.sinceSeq, 0, `${fault}: watcher cursor`);
  }
  assert.equal(writeTrace.filter(call => call.op === 'send').length, 8);
  const timing = (values: number[]) => {
    const ordered = [...values].sort((a, b) => a - b);
    return { n: ordered.length, p50Ms: ordered[Math.ceil(0.5 * ordered.length) - 1],
      p95Ms: ordered[Math.ceil(0.95 * ordered.length) - 1] };
  };
  t.diagnostic(JSON.stringify({
    submitToDurableAcceptance: timing(attempts.map(run => run.accepted - run.submitted)),
    submitToFirstSavedDelta: timing(attempts.map(run => run.firstDelta - run.submitted)),
    disconnectToResumedOutput: timing(attempts.map(run => run.resumed - reconnectAt)),
  }));
});
