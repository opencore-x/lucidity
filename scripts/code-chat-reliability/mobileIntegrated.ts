import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CodeRequest, WorkspaceRun } from '../../packages/shared/src/index.js';
import { LucidRoomClient, makeMobileCodeRequest, roomWsUrl, type AskCallbacks } from '../../apps/mobile/lib/roomClient.js';
import { recoverOrSendCode } from '../../apps/mobile/lib/savedCodeDelivery.js';
import { workerRunMessages } from '../../apps/mobile/lib/workerHistory.js';
import type { OutboxItem } from '../../apps/mobile/lib/outbox.js';
import { CodeRequestSchema, desktopToken, uuidv7, WebSocket, type RoomFrame } from '../../apps/api/test-fixtures/codeReliability.js';
import type { Mark } from './report.js';
import { scopedStatusStage } from './retryEvidence.js';
import { assertWorkspaceIsolation } from './scope.js';

type Fault = 'ack' | 'drop' | 'gap' | 'crash' | 'fifo';
type Wire = (peer: string, raw: string, forward: () => void) => boolean;
type Durable = { command: string | null; terminal: string | null };

export async function exerciseMobile(options: {
  root: string;
  api: string;
  workers: string[];
  mark(id: string, stage: string): void;
  count(id: string, stage: string): number;
  assertRetryEvidence(id: string): void;
  wait(predicate: () => boolean | Promise<boolean>, label: string): Promise<void>;
  durable(id: string): Durable | undefined;
  acceptedEvents(id: string): number;
  release(ids: string[]): void;
  stopDaemon(): Promise<void>;
  bootDaemon(): void;
  desktopOffline(): boolean;
  desktopHistory(worker: string, id: string): Promise<WorkspaceRun | undefined>;
  desktopProjected(worker: string, id: string, prompt: string, review: boolean): boolean;
  desktopScopeAudit(expected: ReadonlyMap<string, string | null>): number;
  submitDesktop(worker: string, prompt: string): Promise<string>;
  intercept(inbound?: Wire, outbound?: Wire): void;
  prepareObservers(): Promise<void>;
}) {
  const { root, workers, wait, mark, count, durable } = options;
  const known = new Map<string, { fault: Fault; worker: string; body?: string; muted: boolean }>();
  const reconnectMarks: Mark[] = [];
  const scopeProbe = { target: '', home: '', pulls: 0, receipts: 0, terminalFrames: 0 };
  let socket: WebSocket | undefined;
  let phone: LucidRoomClient | undefined;
  let computerId: string | undefined;

  options.intercept((peer, raw) => {
    if (peer !== 'mobile' && peer !== 'mobile-scope') return false;
    const wire = JSON.parse(raw);
    const request = wire.request ?? wire;
    if (peer === 'mobile-scope') {
      if (request.kind === 'pull' && request.targetId === scopeProbe.target) scopeProbe.pulls++;
      return false;
    }
    if (request.kind === 'pull') { if (known.has(request.targetId)) mark(request.targetId, 'mobilePull'); return false; }
    const state = known.get(request.id);
    if (!state || request.kind !== 'code') return false;
    const canonical = JSON.stringify(CodeRequestSchema.parse(request));
    if (state.body) assert.equal(canonical, state.body, 'mobile retries retain the exact saved body');
    else state.body = canonical;
    mark(request.id, 'attempt');
    if (state.fault === 'drop' && count(request.id, 'attempt') === 1) {
      mark(request.id, 'dropped');
      return true;
    }
    return false;
  }, (peer, raw, forward) => {
    const frame: RoomFrame = JSON.parse(raw);
    const id = typeof frame.requestId === 'string' ? frame.requestId : '';
    if (peer === 'mobile-scope' && id === scopeProbe.target) {
      // Ignore join replay so a genuine daemon response exercises the explicit pull binding.
      if (!scopeProbe.pulls) return true;
      if (frame.type === 'accepted') {
        assert.equal((frame.scope as { workerId?: string } | undefined)?.workerId, scopeProbe.home);
        scopeProbe.receipts++;
      }
      if (frame.type === 'done') scopeProbe.terminalFrames++;
    }
    const state = known.get(id);
    if (peer !== 'mobile' || !state) return false;
    if (state.muted) {
      if (frame.type === 'accepted') mark(id, 'lostAck');
      return true;
    }
    if (state.fault === 'gap' && frame.type === 'delta') {
      if (!count(id, 'gapInjected')) { mark(id, 'gapInjected'); return true; }
      if (!count(id, 'duplicateInjected')) { mark(id, 'duplicateInjected'); forward(); forward(); return true; }
    }
    return false;
  });

  async function connect() {
    phone?.close();
    const generation = new LucidRoomClient({
      url: roomWsUrl(options.api, 'mobile', undefined, { name: 'Fixture Mobile', kind: 'phone' }),
      getToken: async () => desktopToken,
      autoIncident: false,
      socketFactory(url, config) {
        socket = new WebSocket(url, config);
        return socket as unknown as globalThis.WebSocket;
      },
    });
    phone = generation;
    await generation.connect();
    await wait(() => generation.snapshot().status === 'open' && !!generation.getComputerPresence()?.runtime, 'mobile daemon presence');
    generation.useHere();
    await wait(() => generation.getComputerPresence()?.controllerId === 'mobile', 'mobile relay control');
    computerId ??= generation.getComputerPresence()?.computer?.id;
    assert.ok(computerId);
    assert.equal(generation.getComputerPresence()?.computer?.id, computerId);
    return generation;
  }

  function callbacks(id: string) {
    const deltas: { text: string; seq?: number }[] = [];
    let done: string | undefined;
    let error: string | undefined;
    const cb: AskCallbacks = {
      onAccepted: () => mark(id, 'mobileAck'),
      onDelta: (text, seq) => deltas.push({ text, seq }),
      onDone: text => { mark(id, 'mobileTerminal'); done = text; },
      onError: (_message, _seq, code) => { error = code ?? 'untyped'; },
    };
    return { cb, deltas, get done() { return done; }, get error() { return error; } };
  }
  type Outcome = ReturnType<typeof callbacks>;

  async function submit(client: LucidRoomClient, request: CodeRequest, item: OutboxItem, outcome: Outcome) {
    const worker = request.workerId!;
    await recoverOrSendCode(item, request, '0', {
      assertCurrent: () => assert.equal(phone?.getComputerPresence()?.computer?.id, computerId),
      async save(wire) {
        item.sent = { wire };
        await writeFile(join(root, request.id + '.mobile.json'), JSON.stringify(item), { mode: 0o600 });
        mark(request.id, 'saved');
      },
      async receipt(wire) {
        mark(wire.id, 'statusCheck');
        const query = { repoId: wire.repoId, workerId: worker, requestId: wire.id };
        const snapshot = await client.workspaces({ action: 'delivery-status', ...query });
        mark(wire.id, scopedStatusStage(wire, query, snapshot.delivery));
        return snapshot.delivery;
      },
      send: wire => {
        if (known.get(wire.id)?.fault === 'drop' && count(wire.id, 'attempt')) options.assertRetryEvidence(wire.id);
        client.sendCodeRequest(wire, outcome.cb);
      },
      recover: wire => {
        mark(wire.id, 'mobileReceiptRecovery');
        client.pull(wire.id, 0, outcome.cb, {
          computerId: computerId!, repoId: wire.repoId, workerId: worker, mode: 'worktree',
          current: () => phone === client && phone.getComputerPresence()?.computer?.id === computerId,
        });
      },
    });
  }

  const results: { fault: Fault; turns: number; retries: number; completed: number; uncertain: number }[] = [];
  let lastRequest: CodeRequest | undefined;
  try {
    await options.prepareObservers();
    let client = await connect();
    const worker = workers[0]!;
    const prompt = 'Fixture Desktop message recovered on mobile';
    const desktopId = await options.submitDesktop(worker, prompt);
    await wait(() => count(desktopId, 'deltaSaved') === 1, 'Desktop provider start with mobile observing');
    options.release([desktopId]);
    await wait(() => !!durable(desktopId)?.terminal, 'Desktop terminal saved for a mobile pull');
    const inbound = callbacks(desktopId);
    client.pull(desktopId, 0, inbound.cb, {
      computerId: computerId!, repoId: 'fixture-repo', workerId: worker, mode: 'worktree',
      current: () => client.getComputerPresence()?.computer?.id === computerId,
    });
    await wait(() => inbound.done === 'Fixture reply', 'mobile pulls the Desktop-origin reply');
    assert.deepEqual(inbound.deltas.map(delta => delta.text), ['Fixture reply']);
    assert.equal(count(desktopId, 'mobileTerminal'), 1);
    const counterpart = await client.workspaces({ action: 'history', repoId: 'fixture-repo', workerId: worker });
    const mobileRun = counterpart.runs?.find(run => run.requestId === desktopId);
    assert.ok(mobileRun?.terminated);
    assert.equal(mobileRun.prompt, prompt);
    await wait(() => options.desktopProjected(worker, desktopId, prompt, false), 'Desktop-origin turn on the Desktop observer');
    assert.deepEqual(await options.desktopHistory(worker, desktopId), mobileRun);
    assert.equal(options.acceptedEvents(desktopId), 1);
    assert.equal(count(desktopId, 'commit'), 1);
    assert.equal(count(desktopId, 'provider'), 1);
    mark(desktopId, 'completed');
    client = await connect();
    for (const fault of ['ack', 'drop', 'gap', 'fifo', 'crash'] as const) {
      const turnFor = (worker: string, index: number, afterRequestId?: string) => {
        const request = CodeRequestSchema.parse({ ...makeMobileCodeRequest({
          id: uuidv7(), workerId: worker, repoId: 'fixture-repo', afterRequestId, prompt: `Fixture mobile ${fault} ${index}`,
        }), expectedConversationRevision: '0' });
        const item: OutboxItem = { id: request.id, computerId: computerId!, key: `worker:${worker}`,
          createdAt: Date.now(), text: request.prompt, repoId: request.repoId, revision: '0' };
        known.set(request.id, { fault, worker, muted: fault === 'ack' });
        mark(request.id, 'submit');
        return { request, item, outcome: callbacks(request.id) };
      };
      const turns = workers.map((worker, index) => turnFor(worker, index));
      const ids = turns.map(({ request }) => request.id);
      await Promise.all(turns.map(turn => submit(client, turn.request, turn.item, turn.outcome)));
      if (fault === 'fifo') {
        await wait(() => ids.every(id => count(id, 'deltaSaved') === 1), 'first FIFO turn running in each lane');
        const next = turns.map(({ request }, index) => turnFor(request.workerId!, workers.length + index, request.id));
        await Promise.all(next.map(turn => submit(client, turn.request, turn.item, turn.outcome)));
        await wait(() => next.every(({ request }) => count(request.id, 'commit') === 1), 'followers admitted while predecessors are running');
        assert.ok(next.every(({ request }) => count(request.id, 'provider') === 0));
        options.release(ids);
        turns.push(...next);
        ids.push(...next.map(({ request }) => request.id));
      }
      let recoveryReady: number | undefined;
      if (fault === 'drop' || fault === 'ack') {
        if (fault === 'drop') {
          await wait(() => ids.every(id => count(id, 'dropped') === 1), 'mobile wire drop');
          assert.ok(ids.every(id => !durable(id)));
        } else {
          await wait(() => ids.every(id => count(id, 'lostAck') > 0 && count(id, 'deltaSaved') === 1), 'mobile commit with all output withheld');
          options.release(ids);
          await wait(() => ids.every(id => !!durable(id)?.terminal), 'mobile committed terminal behind lost delivery');
        }
        // Fresh room client and outbox reload simulate an app process restart.
        client = await connect();
        recoveryReady = performance.now();
        for (const turn of turns) {
          const item = JSON.parse(await readFile(join(root, turn.request.id + '.mobile.json'), 'utf8')) as OutboxItem;
          assert.ok(item.sent?.wire);
          turn.outcome = callbacks(turn.request.id);
          known.get(turn.request.id)!.muted = false;
          await submit(client, turn.request, item, turn.outcome);
        }
      }
      await wait(() => ids.every(id => count(id, 'deltaSaved') === 1), 'mobile provider start on every worktree');
      if (fault === 'crash') {
        assert.ok(ids.every(id => durable(id)?.terminal === null));
        await options.stopDaemon();
        await wait(() => options.desktopOffline() && phone?.getComputerPresence()?.daemonConnected === false, 'clients observe daemon crash');
        options.bootDaemon();
        await wait(() => client.getComputerPresence()?.daemonConnected === true && !!client.getComputerPresence()?.runtime, 'mobile daemon presence after restart');
        recoveryReady = performance.now();
      } else if (fault !== 'ack') options.release(ids);

      for (const { request, outcome } of turns) {
        const { id, workerId } = request;
        await wait(() => !!durable(id)?.terminal, 'durable terminal');
        if (fault !== 'crash') {
          await wait(() => outcome.done !== undefined, 'mobile streamed terminal');
          assert.equal(outcome.done, 'Fixture reply');
          assert.deepEqual(outcome.deltas.map(delta => delta.text), ['Fixture reply']);
          assert.equal(count(id, 'mobileTerminal'), 1);
        }
        if (fault === 'gap') {
          assert.equal(count(id, 'gapInjected'), 1);
          assert.equal(count(id, 'duplicateInjected'), 1);
          assert.ok(count(id, 'mobilePull') > 0, 'out of order terminal needs scoped pull');
        }
        assert.equal(count(id, 'attempt'), fault === 'drop' ? 2 : 1);
        if (fault === 'ack') assert.equal(count(id, 'statusAccepted'), 1);
        assert.equal(count(id, 'commit'), 1);
        assert.equal(count(id, 'provider'), 1);
        if (request.afterRequestId) assert.equal(count(id, 'fixtureResumed'), 1, 'queued follower uses its predecessor session');
        assert.equal(options.acceptedEvents(id), 1);
        assert.equal(JSON.stringify(CodeRequestSchema.parse(JSON.parse(durable(id)!.command!))), known.get(id)?.body);
        const mobileHistory = await client.workspaces({ action: 'history', repoId: request.repoId, workerId });
        const mobileRun = mobileHistory.runs?.find(run => run.requestId === id);
        assert.ok(mobileRun?.terminated);
        assert.equal(mobileRun.prompt, request.prompt);
        const mobileProjection = workerRunMessages(mobileRun);
        assert.ok(mobileProjection.some(message => message.role === 'user' && message.text === request.prompt));
        if (fault === 'crash') {
          assert.equal(mobileRun.frames.at(-1)?.code, 'interrupted_unknown');
          assert.ok(mobileProjection.some(message => message.role === 'lucid' &&
            message.state === 'error' && message.errorCode === 'interrupted_unknown'));
        } else {
          assert.ok(mobileProjection.some(message => message.role === 'lucid' && message.text === 'Fixture reply' && message.state === 'done'));
        }
        await wait(() => options.desktopProjected(workerId!, id, request.prompt, fault === 'crash'), 'Desktop canonical projection');
        assert.deepEqual(await options.desktopHistory(workerId!, id), mobileRun);
        if (recoveryReady !== undefined) reconnectMarks.push({ id, stage: fault, ms: performance.now() - recoveryReady });
        mark(id, fault === 'crash' ? 'reviewRequired' : 'completed');
        lastRequest = request;
      }
      results.push({ fault, turns: ids.length, retries: fault === 'drop' ? ids.length : 0,
        completed: fault === 'crash' ? 0 : ids.length, uncertain: fault === 'crash' ? ids.length : 0 });
    }
    assert.ok(lastRequest && socket);
    const previous = client.getComputerPresence()!;
    assert.ok(previous.computer);
    const attempts = count(lastRequest.id, 'attempt');
    const pulls = count(lastRequest.id, 'mobilePull');
    // Change the identity through the real socket callback. A foreign peer is
    // simulated here, so the relay and daemon remain single-account fixtures.
    socket.emit('message', Buffer.from(JSON.stringify({
      ...previous, computer: { ...previous.computer, id: 'different-fixture-computer' },
    })), false);
    assert.equal(client.getComputerPresence()?.computer?.id, 'different-fixture-computer');
    const foreign = callbacks(lastRequest.id);
    client.sendCodeRequest(lastRequest, foreign.cb);
    client.pull(lastRequest.id, 0, foreign.cb, {
      computerId: previous.computer.id, repoId: lastRequest.repoId, workerId: lastRequest.workerId,
      mode: 'worktree', current: () => false,
    });
    await wait(() => foreign.error === 'unsent', 'mobile rejects a send bound to the previous computer');
    assert.equal(count(lastRequest.id, 'attempt'), attempts);
    assert.equal(count(lastRequest.id, 'mobilePull'), pulls);
    socket.emit('message', Buffer.from(JSON.stringify(previous)), false);
    assert.equal(client.getComputerPresence()?.computer?.id, previous.computer.id);
    const stale = CodeRequestSchema.parse({ ...lastRequest, id: uuidv7(), expectedConversationRevision: 'old' });
    let staleRejected = false;
    client.sendCodeRequest(stale, { ...callbacks(stale.id).cb, onError: message => {
      staleRejected = /conversation changed/i.test(message);
    } });
    await wait(() => staleRejected, 'daemon rejects a stale conversation revision');
    assert.equal(durable(stale.id)?.command, null);
    assert.equal(options.acceptedEvents(stale.id), 0);
    assert.equal(count(stale.id, 'provider'), 0);
    if (workers.length > 1) {
      const other = workers.find(worker => worker !== lastRequest!.workerId)!;
      await assert.rejects(client.workspaces({
        action: 'delivery-status', repoId: lastRequest.repoId, workerId: other, requestId: lastRequest.id,
      }), /belongs to another conversation/i);
      scopeProbe.target = desktopId;
      scopeProbe.home = worker;
      const wrongWorker = workers[1]!;
      let probeSocket: WebSocket | undefined;
      const surfaced: string[] = [];
      let checkingSavedOutput = false;
      const probe = new LucidRoomClient({
        url: roomWsUrl(options.api, 'mobile-scope', undefined, { name: 'Fixture scope probe', kind: 'phone' }),
        getToken: async () => desktopToken,
        autoIncident: false,
        socketFactory(url, config) {
          probeSocket = new WebSocket(url, config);
          return probeSocket as unknown as globalThis.WebSocket;
        },
        onObservedEvent: event => { if (event.requestId === desktopId) surfaced.push(`observed:${event.type}`); },
      });
      try {
        await probe.connect();
        await wait(() => probe.snapshot().status === 'open' && !!probe.getComputerPresence()?.runtime, 'scope probe presence');
        probe.pull(desktopId, 0, {
          onAccepted: () => { surfaced.push('accepted'); },
          onDelta: () => { surfaced.push('delta'); },
          onDone: () => { surfaced.push('done'); },
          onError: (_message, _seq, code) => { surfaced.push(`error:${code ?? 'untyped'}`); },
          onInterrupted: () => { checkingSavedOutput = true; },
        }, {
          computerId: computerId!, repoId: 'fixture-repo', workerId: wrongWorker, mode: 'worktree',
          current: () => probe.getComputerPresence()?.computer?.id === computerId,
        });
        await wait(() => scopeProbe.terminalFrames > 0 && probe.snapshot().pending === 0, 'mobile rejects foreign scoped pull response');
        // The response on the same socket is a barrier for preceding frames.
        const snapshot = await probe.workspaces({ action: 'history', repoId: 'fixture-repo', workerId: wrongWorker });
        assert.ok(!snapshot.runs?.some(run => run.requestId === desktopId));
        assert.equal(scopeProbe.pulls, 1);
        assert.equal(scopeProbe.receipts, 1);
        assert.equal(scopeProbe.terminalFrames, 1);
        assert.ok(checkingSavedOutput, 'mobile starts scoped recovery before the daemon replies');
        assert.deepEqual(surfaced, [], 'foreign receipt and suffix must never reach projection callbacks');
      } finally {
        probe.close();
        probeSocket?.terminate();
      }
    }
    const expected = new Map([[desktopId, worker], ...[...known].map(([id, turn]): [string, string] => [id, turn.worker])]);
    const mobileRows = [];
    for (const workspace of workers) {
      const snapshot = await client.workspaces({ action: 'history', repoId: 'fixture-repo', workerId: workspace });
      const requestIds = new Set<string>();
      for (const run of snapshot.runs ?? []) {
        if (workerRunMessages(run).length) requestIds.add(run.requestId);
      }
      for (const [id, home] of expected) {
        if (home === workspace) assert.ok(requestIds.has(id), 'mobile scope audit requires each expected home projection');
      }
      mobileRows.push({ workspace, requestIds });
    }
    return { results, identityRefusals: 1, staleRevisionRefusals: 1, wrongWorkspaceRefusals: Number(workers.length > 1),
      mobileForeignPulls: scopeProbe.pulls, mobileForeignReceipts: scopeProbe.receipts,
      mobileForeignTerminalFrames: scopeProbe.terminalFrames,
      mobileHistoryAbsenceChecks: assertWorkspaceIsolation(mobileRows, expected),
      desktopSnapshotAbsenceChecks: options.desktopScopeAudit(expected),
      desktopToMobile: 1, convergence: reconnectMarks.map(({ stage, ms }) => ({ scenario: stage, ms })) };
  } finally {
    phone?.close();
    socket?.terminate();
    options.intercept();
  }
}
