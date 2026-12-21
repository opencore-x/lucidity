import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { arch, cpus, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
// @ts-expect-error Node 22 runtime API with Node 20 declarations in this checkout.
import { DatabaseSync } from 'node:sqlite';
import {
  account, RoomClient, startDaemonBridge, startRelay, uuidv7, WebSocket,
  type ClientSocket, type RoomFrame,
} from '../../apps/api/test-fixtures/codeReliability.js';
import { CodeRequestSchema, HarnessRequestSchema, type HarnessRequestInput } from '../../packages/shared/src/index.js';
import { codeReceiptDecision } from '../../packages/shared/src/codeDelivery.js';
import { FileDeliveryStore } from '../../apps/desktop/src/deliveryStore.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import { RemoteWorkbench } from '../../apps/desktop/src/workbench.js';
import { inspectProjection } from './convergence.js';
import { LocalFixtureAuthority, type Grant } from './localAuthority.js';
import { report, statusStage, type Mark } from './report.js';

const computer = 'fixture-computer';
const repository = 'fixture-repo';
const desktop = 'fixture-desktop';
const observer = 'fixture-observer';
const protocol = 1;
const daemonFile = fileURLToPath(new URL('./daemon.ts', import.meta.url));
const now = () => performance.timeOrigin + performance.now();

class LocalSocket implements ClientSocket {
  readyState = 0;
  onopen: ClientSocket['onopen'] = null;
  onmessage: ClientSocket['onmessage'] = null;
  onclose: ClientSocket['onclose'] = null;
  onerror: ClientSocket['onerror'] = null;

  constructor(public readonly grant: Grant, public readonly handle: (socket: LocalSocket, raw: string) => void) {}
  send(raw: string) { this.handle(this, raw); }
  emit(frame: RoomFrame) { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) }); }
  close() { this.readyState = 3; }
}

async function until(predicate: () => boolean | Promise<boolean>, label: string) {
  const deadline = performance.now() + 10_000;
  do {
    if (await predicate()) return;
    await delay(5);
  } while (performance.now() < deadline);
  assert.fail(`Timed out waiting for ${label}`);
}

async function run(lanes: number, rounds: number) {
  const root = mkdtempSync(join(tmpdir(), 'code-local-proof-'));
  const workers = Array.from({ length: lanes }, () => uuidv7());
  const marks: Mark[] = [];
  const attempts = new Map<string, string>();
  const routes = new Map<string, 'local' | 'relay'>();
  const replies = new Map<string, LocalSocket>();
  const pending: Promise<void>[] = [];
  const sockets = new Set<LocalSocket>();
  let hello: RoomFrame | undefined;
  let localConnection: LocalSocket | undefined;
  let relay: Awaited<ReturnType<typeof startRelay>> | undefined;
  let upstream: WebSocket | undefined;
  let upstreamReady = false;
  let relayClient: RoomClient | undefined;
  let observerClient: RoomClient | undefined;
  let relayControl: { controllerId: unknown; revision: unknown } | undefined;
  let child: ReturnType<typeof fork> | undefined;
  let exited: Promise<void> | undefined;
  let armedWorker: string | undefined;
  let admissionState: 'pause' | 'resume' | undefined;
  let db: DatabaseSync | undefined;
  let muteAck: string | undefined;
  let dropRelayAck: string | undefined;
  let wanJitter = false;
  let clock = 0;
  const authority = new LocalFixtureAuthority(() => clock, repository, desktop, protocol);
  const grant: Grant = { account, computer, device: desktop, protocol, token: randomUUID(), expiresAt: 600_000,
    write: true, workers: new Set(workers) };
  const reader: Grant = { ...grant, device: observer, token: randomUUID(), write: false };
  authority.provision(grant);
  authority.provision(reader);
  const mark = (id: string, stage: string) => marks.push({ id, stage, ms: now() });
  const count = (id: string, stage: string) => marks.filter(row => row.id === id && row.stage === stage).length;
  const stats = { denied: {} as Record<string, number>, upstreamConnections: 0, withheldAcks: 0,
    observerConvergences: 0, senderConvergences: 0, uncertain: 0 };
  const daemonProtocol = () => (hello?.runtime as { protocol?: number } | undefined)?.protocol;
  const sendUpstream = (raw: string) => { if (upstreamReady) upstream!.send(raw); };
  const bridge = await startDaemonBridge(raw => {
    const frame = JSON.parse(raw) as RoomFrame;
    if (frame.type === 'computer_hello') {
      hello = frame;
      for (const socket of sockets) presence(socket);
      sendUpstream(raw);
      return;
    }
    const id = typeof frame.requestId === 'string' ? frame.requestId : undefined;
    if (id && replies.has(id)) {
      const socket = replies.get(id)!;
      replies.delete(id);
      if (authority.session(socket.grant, daemonProtocol())) socket.emit(frame);
      return;
    }
    if (id && attempts.has(id) && localConnection && authority.session(localConnection.grant, daemonProtocol())) {
      if (id === muteAck) {
        if (frame.type === 'accepted') { stats.withheldAcks++; mark(id, 'lostAck'); }
        if (frame.type === 'done') mark(id, 'mutedTerminal');
      } else {
        localConnection.emit(frame);
      }
    }
    sendUpstream(raw);
  });

  function presence(socket: LocalSocket) {
    if (!authority.session(socket.grant, daemonProtocol())) return;
    socket.emit({ type: 'presence', daemonConnected: true, automaticControl: 1,
      readOnly: !socket.grant.write || !authority.controls(socket.grant.device), controlRevision: authority.revision,
      computer: { id: computer, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
      runtime: hello?.runtime });
  }

  function admit(identity: Grant, raw: string, reject: (frame: RoomFrame) => void,
    forward: (wire: string, request: ReturnType<typeof HarnessRequestSchema.parse>) => void, relayRoute = false) {
    const wire = JSON.parse(raw);
    if (wire.type === 'client_activity' || wire.t === 'ka') return;
    const request = HarnessRequestSchema.parse(wire.request ?? wire);
    const session = authority.session(identity, daemonProtocol());
    // The relay revision is a different namespace. Match its current controller
    // and epoch before checking the fixture authority shared by both paths.
    const revision = relayRoute && request.kind !== 'permission' && request.kind !== 'workspace-io' &&
      wire.type === 'client_command'
      ? relayControl?.controllerId === identity.device && relayControl.revision === wire.revision ? authority.revision : undefined
      : wire.revision;
    const refusal = !session ? 'session_refused'
      : (wire.computerId !== undefined && wire.computerId !== computer) ? 'scope_refused'
      : relayRoute && (request.kind === 'permission' || request.kind === 'workspace-io') ? 'control_refused'
      : authority.check(session, request, revision);
    if (refusal) {
      stats.denied[refusal] = (stats.denied[refusal] ?? 0) + 1;
      reject({ type: 'error', requestId: request.id, code: refusal, message: refusal });
      return;
    }
    if (request.kind === 'code') {
      const body = JSON.stringify(request);
      if (attempts.has(request.id)) assert.equal(body, attempts.get(request.id));
      else attempts.set(request.id, body);
      routes.set(request.id, relayRoute ? 'relay' : 'local');
      mark(request.id, 'attempt');
    }
    forward(JSON.stringify(request), request);
  }

  function localSocket(identity: Grant) {
    const socket = new LocalSocket(identity, (current, raw) => {
      admit(identity, raw, frame => queueMicrotask(() => current.emit(frame)), (wire, request) => {
        if (request.kind !== 'code' && request.kind !== 'pull') replies.set(request.id, current);
        bridge.send(wire);
      });
    });
    sockets.add(socket);
    queueMicrotask(() => {
      if (socket.readyState === 3) return;
      socket.readyState = 1;
      socket.onopen?.({});
      presence(socket);
    });
    return socket;
  }

  const newClient = (deviceId: string, socket: (url: string) => ClientSocket) =>
    new RoomClient({ url: 'ws://127.0.0.1/api/room', deviceId, automaticControl: deviceId === desktop,
      requestId: uuidv7, requestTimeoutMs: 2000, retryMs: 30, socket });
  const local = newClient(desktop, () => localConnection = localSocket(grant));
  function observeSender(client: RoomClient, route: 'local' | 'relay') {
    client.subscribe(event => {
      if (event.type !== 'frame' || typeof event.frame.requestId !== 'string') return;
      const id = event.frame.requestId;
      if (routes.get(id) !== route) return;
      const stage = event.frame.type === 'accepted' ? 'senderAck' : event.frame.type === 'delta' ? 'senderDelta' : undefined;
      if (stage && !count(id, stage)) mark(id, stage);
    });
  }
  observeSender(local, 'local');
  function boot() {
    child = fork(daemonFile, [root, bridge.api], { env: {
      PATH: process.env.PATH, HOME: root, USERPROFILE: root, TMPDIR: root,
      LUCIDITY_FIXTURE_LOCAL: '1',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-git-config'),
    }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    exited = new Promise(resolve => child!.once('exit', () => resolve()));
    child.on('message', (message: Mark | { armedWorkerId: string } | { admission: 'pause' | 'resume' }) => {
      if ('armedWorkerId' in message) armedWorker = message.armedWorkerId;
      else if ('admission' in message) admissionState = message.admission;
      else marks.push(message);
    });
  }
  async function stop() {
    hello = undefined;
    child?.kill('SIGKILL');
    await exited;
    child = undefined;
  }
  async function connectRelay() {
    relay = await startRelay((peer, raw, forward) => {
      if (peer === 'daemon') { forward(); return; }
      const identity = peer === desktop ? grant : reader;
      const wire = JSON.parse(raw);
      if (wire.type === 'client_activity' || wire.t === 'ka') { forward(); return; }
      admit(identity, raw, () => {}, (_body, request) => {
        if (request.kind === 'code') {
          mark(request.id, 'relayIngress');
          if (wanJitter) {
            const jitter = 20 + workers.indexOf(request.workerId!) * 5;
            const revision = authority.revision;
            pending.push(delay(jitter).then(() => {
              if (authority.session(identity, daemonProtocol()) && authority.revision === revision &&
                  authority.controls(identity.device) && relayControl?.controllerId === identity.device &&
                  relayControl.revision === wire.revision) forward();
            }));
            return;
          }
        }
        forward();
      }, true);
    }, (peer, raw, forward) => {
      const frame = JSON.parse(raw) as RoomFrame;
      if (peer === desktop && frame.type === 'presence')
        relayControl = { controllerId: frame.controllerId, revision: frame.controlRevision };
      if (peer === 'daemon' && frame.kind === 'code' && typeof frame.id === 'string') mark(frame.id, 'relayForward');
      if (peer === desktop && frame.type === 'accepted' && dropRelayAck && frame.requestId === dropRelayAck) {
        stats.withheldAcks++;
        mark(dropRelayAck, 'lostAck');
        return;
      }
      forward();
    }, (device, authorization) => {
      const identity = device === desktop ? grant : device === observer ? reader : undefined;
      return !!identity && authorization === `Bearer ${identity.token}` && !!authority.session(identity, daemonProtocol());
    });
    upstream = new WebSocket(`${relay.room}?role=daemon&machine=Fixture&device=${computer}`, {
      headers: { Authorization: 'Bearer luc_reliability_fixture' },
    });
    upstream.on('open', () => {
      upstreamReady = true;
      stats.upstreamConnections++;
      if (hello) sendUpstream(JSON.stringify(hello));
    });
    upstream.on('message', raw => bridge.send(raw.toString()));
    const dial = (identity: Grant) => (url: string) => new WebSocket(url.replace('ws://127.0.0.1/api/room', relay!.room), {
      headers: { Authorization: `Bearer ${identity.token}` },
    });
    relayClient = newClient(desktop, dial(grant));
    observeSender(relayClient, 'relay');
    relayClient.start();
    await until(() => !!relayClient?.presence?.runtime && relayClient.presence.readOnly === false, 'real relay controller');
    observerClient = newClient(observer, dial(reader));
    observerClient.subscribe(event => {
      if (event.type === 'frame' && event.frame.type === 'done' && typeof event.frame.requestId === 'string' &&
          !count(event.frame.requestId, 'observerLiveTerminal')) mark(event.frame.requestId, 'observerLiveTerminal');
    });
    observerClient.start();
    await until(() => observerClient?.presence?.readOnly === true, 'real relay observer');
  }

  const workspace = (action: 'history' | 'delivery-status', index: number, requestId?: string) => ({
    id: uuidv7(), kind: 'workspaces' as const, command: { action, repoId: repository, workerId: workers[index]!, requestId },
  });
  const code = (index: number, label: string) => CodeRequestSchema.parse({
    kind: 'code', id: uuidv7(), repoId: repository, workerId: workers[index], senderKind: 'human',
    queue: true, stream: true, prompt: label, expectedConversationRevision: '0',
  });
  const row = (id: string) => db!.prepare('SELECT command, terminal FROM runs WHERE id=?').get(id);
  async function receipt(client: RoomClient, index: number, request: ReturnType<typeof code>) {
    mark(request.id, 'statusCheck');
    const result = await client.request(workspace('delivery-status', index, request.id));
    assert.equal(result.kind, 'workspaces');
    mark(request.id, statusStage(request.id, result.snapshot.delivery));
    const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    return codeReceiptDecision(result.snapshot.delivery, request.id, request.expectedConversationRevision!, digest);
  }
  async function project(client: RoomClient, index: number, request: ReturnType<typeof code>, uncertain = false) {
    const result = await client.request(workspace('history', index));
    assert.equal(result.kind, 'workspaces');
    const match = result.snapshot.runs?.find(run => run.requestId === request.id);
    assert.ok(match?.terminated);
    assert.equal(match.prompt, request.prompt);
    const terminal = match.frames.at(-1);
    assert.equal(terminal?.type, uncertain ? 'error' : 'done');
    if (uncertain) assert.equal(terminal?.code, 'interrupted_unknown');
    else assert.equal(terminal?.text, 'Fixture reply');
    return match;
  }
  async function pull(client: RoomClient, request: ReturnType<typeof code>) {
    const cursor = db!.prepare('SELECT cursor FROM runs WHERE id=?').get(request.id)!.cursor as number;
    const frames: RoomFrame[] = [];
    const off = client.subscribe(event => {
      if (event.type === 'frame' && event.frame.requestId === request.id) frames.push(event.frame);
    });
    try {
      client.send({ id: uuidv7(), kind: 'pull', targetId: request.id, sinceSeq: cursor - 1 });
      await until(() => !!frames.length, 'terminal suffix');
      assert.deepEqual(frames.map(frame => frame.seq), [cursor]);
    } finally { off(); }
  }
  function completed(request: ReturnType<typeof code>) {
    const id = request.id;
    assert.equal(count(id, 'commit'), 1);
    assert.equal(count(id, 'provider'), 1);
    assert.equal(db!.prepare("SELECT COUNT(*) AS n FROM events WHERE run_id=? AND json_extract(frame,'$.type')='accepted'").get(id)!.n, 1);
    assert.deepEqual(JSON.parse(String(row(id)?.command)), JSON.parse(JSON.stringify(request)));
    mark(id, 'completed');
  }
  async function batch(client: RoomClient, label: string, number: number) {
    const turns = [];
    for (let round = 0; round < number; round++) {
      const requests = workers.map((_, index) => code(index, `${label} ${round}/${index}`));
      requests.forEach(request => { mark(request.id, 'submit'); client.send(request); });
      await until(() => requests.every(request => count(request.id, 'deltaSaved') === 1), 'parallel provider starts');
      child!.send({ release: requests.map(request => request.id) });
      await until(() => requests.every(request => row(request.id)?.terminal), 'durable terminals');
      await until(() => requests.every(request => count(request.id, 'senderAck') === 1), 'sender acceptance frames');
      if (observerClient) await until(() => requests.every(request => count(request.id, 'observerLiveTerminal') === 1), 'remote live terminals');
      for (const [index, request] of requests.entries()) {
        assert.equal(await receipt(client, index, request), 'accepted');
        const projected = await project(client, index, request);
        mark(request.id, 'senderTerminal');
        stats.senderConvergences++;
        if (observerClient) {
          assert.deepEqual(await project(observerClient, index, request), projected);
          mark(request.id, 'observerTerminal');
          stats.observerConvergences++;
        }
        completed(request);
        turns.push({ index, request });
      }
    }
    const ids = new Set(turns.map(({ request }) => request.id));
    const measurement = report(marks.filter(mark => ids.has(mark.id)), { label });
    const missingSamples = Object.fromEntries(Object.entries(measurement.latency)
      .map(([interval, timing]) => [interval, measurement.turns - timing.n]));
    return { measurement: { ...measurement, missingSamples }, turns };
  }
  async function expectRefused(identity: Grant, request: HarnessRequestInput, code: string, revision = authority.revision) {
    const socket = localSocket(identity);
    await until(() => socket.readyState === 1, 'local fixture socket');
    let frame: RoomFrame | undefined;
    socket.onmessage = ({ data }) => { frame = JSON.parse(String(data)); };
    socket.send(JSON.stringify({ request, computerId: computer, revision }));
    await until(() => frame?.requestId === request.id, 'correlated authorization refusal');
    assert.equal(frame?.code, code);
    socket.close();
  }
  async function coldWorkbenchTurn() {
    const outbox = new FileDeliveryStore(join(root, 'outbox-proof'), {
      available: async () => true, encrypt: async text => Buffer.from(text), decrypt: async bytes => bytes.toString(),
    });
    const identity = JSON.stringify([account, computer]);
    let saved: ReturnType<typeof code> | undefined;
    const bench = new RemoteWorkbench({
      client: local, subscribe: listener => local.subscribe(listener),
      get view(): ConnectionView {
        return { auth: 'signed-in', connected: local.connected, presence: local.presence, workReady: !!local.presence?.runtime,
          account: { id: account, name: 'Fixture', email: 'fixture@example.invalid' } };
      },
    }, () => {}, () => true, { store: {
      list: key => outbox.list(key),
      remove: (key, id) => outbox.remove(key, id),
      async put(delivery) {
        await outbox.put(delivery);
        if (delivery.request.kind === 'code') saved = CodeRequestSchema.parse(delivery.request);
      },
    }, retryMs: 250 });
    try {
      presence(localConnection!);
      await bench.refresh();
      const workspace = bench.snapshot.workspaces.find(row => row.workerId === workers[0]);
      assert.ok(workspace);
      await bench.call('activate', { workspaceId: workspace.id });
      const prompt = 'Offline Desktop outbox proof';
      await bench.call('send', { workspaceId: workspace.id, text: prompt });
      const request = saved;
      assert.ok(request, 'Desktop must persist the submitted ID before sending');
      await until(() => count(request.id, 'deltaSaved') === 1, 'cold Desktop provider start');
      child!.send({ release: [request.id] });
      await until(() => inspectProjection(bench.snapshot.workspaces.find(row => row.id === workspace.id),
        { workspaceId: workspace.id, requestId: request.id, prompt }, false).converged, 'cold Desktop prompt and reply');
      await until(async () => (await outbox.list(identity)).length === 0, 'Desktop clears the accepted outbox');
      completed(request);
      return request;
    } finally {
      bench.close();
    }
  }

  try {
    const repo = join(root, 'repo');
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: {
      PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'empty-git-config'),
    } });
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'Fixture');
    boot();
    await until(() => !!hello, 'local daemon hello before any relay exists');
    local.start();
    await until(() => !!local.presence?.runtime, 'authenticated local presence');
    db = new DatabaseSync(join(root, 'turns', 'runtime.sqlite'));
    for (const workerId of workers) {
      const created = await local.request({ id: uuidv7(), kind: 'workspaces', command: {
        action: 'create', repoId: repository, workerId, title: 'Fixture',
      } });
      assert.equal(created.kind, 'workspaces');
      assert.equal(created.snapshot.workers.find(worker => worker.workerId === workerId)?.state, 'ready');
    }
    const fromDesktop = await coldWorkbenchTurn();
    const cold = await batch(local, 'coldLocal', 1);
    assert.equal(relay, undefined);
    assert.equal(upstream, undefined);
    assert.equal(stats.upstreamConnections, 0);
    await pull(local, cold.turns[0]!.request);
    await connectRelay();
    assert.deepEqual(await project(observerClient!, 0, fromDesktop), await project(local, 0, fromDesktop));
    stats.senderConvergences++;
    stats.observerConvergences++;
    for (const { index, request } of cold.turns) {
      assert.deepEqual(await project(observerClient!, index, request), await project(local, index, request));
      stats.observerConvergences++;
    }
    const relayProfile = await batch(relayClient!, 'relay', rounds);
    const localProfile = await batch(local, 'localWithObserver', rounds);
    wanJitter = true;
    const jitter = await batch(relayClient!, 'relayJitter', 1);
    wanJitter = false;

    const lost = code(0, 'Acknowledgement lost on local route');
    muteAck = lost.id;
    mark(lost.id, 'submit');
    local.send(lost);
    await until(() => stats.withheldAcks === 1 && count(lost.id, 'deltaSaved') === 1, 'commit with withheld acknowledgement');
    assert.ok(row(lost.id));
    assert.equal(await receipt(relayClient!, 0, lost), 'accepted');
    assert.equal(count(lost.id, 'attempt'), 1, 'accepted receipt must never resend');
    child!.send({ release: [lost.id] });
    await until(() => count(lost.id, 'mutedTerminal') === 1, 'lost-ack terminal withheld from the local socket');
    muteAck = undefined;
    await pull(local, lost);
    assert.deepEqual(await project(local, 0, lost), await project(observerClient!, 0, lost));
    completed(lost);

    const dropped = code(0, 'Acknowledgement dropped by the WAN fixture');
    dropRelayAck = dropped.id;
    mark(dropped.id, 'submit');
    relayClient!.send(dropped);
    await until(() => count(dropped.id, 'lostAck') === 1 && count(dropped.id, 'deltaSaved') === 1, 'relay acknowledgement drop');
    assert.equal(await receipt(local, 0, dropped), 'accepted');
    assert.equal(count(dropped.id, 'attempt'), 1);
    child!.send({ release: [dropped.id] });
    await until(() => count(dropped.id, 'observerLiveTerminal') === 1, 'terminal after WAN drop');
    dropRelayAck = undefined;
    assert.deepEqual(await project(local, 0, dropped), await project(observerClient!, 0, dropped));
    completed(dropped);

    const before = code(0, 'Interrupted before admission');
    child!.send({ pauseBeforeCommitWorkerId: workers[0] });
    await until(() => armedWorker === workers[0], 'pre-commit pause armed');
    mark(before.id, 'submit');
    relayClient!.send(before);
    await until(() => count(before.id, 'beforeCommitPaused') === 1, 'pause at SQLite admission');
    assert.equal(row(before.id), undefined);
    await stop();
    assert.equal(row(before.id), undefined);
    boot();
    await until(() => !!hello, 'same database after restart');
    assert.equal(await receipt(local, 0, before), 'resend', 'an explicit matching missing receipt is required to retry');
    local.send(before);
    await until(() => count(before.id, 'deltaSaved') === 1, 'same ID accepted once after restart');
    child!.send({ release: [before.id] });
    await until(() => !!row(before.id)?.terminal, 'recovered terminal');
    assert.deepEqual(await project(local, 0, before), await project(observerClient!, 0, before));
    completed(before);

    const interrupted = code(0, 'Interrupted after provider start');
    mark(interrupted.id, 'submit');
    local.send(interrupted);
    await until(() => count(interrupted.id, 'deltaSaved') === 1, 'in-flight turn before daemon interruption');
    await stop();
    boot();
    await until(() => !!hello && !!row(interrupted.id)?.terminal, 'uncertain outcome after restart');
    assert.equal(await receipt(relayClient!, 0, interrupted), 'accepted');
    assert.equal(count(interrupted.id, 'attempt'), 1);
    assert.equal(count(interrupted.id, 'commit'), 1);
    assert.equal(count(interrupted.id, 'provider'), 1);
    assert.deepEqual(await project(local, 0, interrupted, true), await project(observerClient!, 0, interrupted, true));
    mark(interrupted.id, 'reviewRequired');
    stats.uncertain++;

    const stale = { ...code(0, 'Old workspace revision'), expectedConversationRevision: 'obsolete' };
    await assert.rejects(local.request(stale), /conversation changed/i);
    assert.equal(row(stale.id)?.command, null, 'a logged rejection is not an accepted command');
    const refusedRevision = await local.request(workspace('delivery-status', 0, stale.id));
    assert.equal(refusedRevision.kind, 'workspaces');
    assert.equal(refusedRevision.snapshot.delivery?.state, 'unavailable');
    assert.equal(count(stale.id, 'commit'), 0);
    assert.equal(count(stale.id, 'provider'), 0);
    child!.send({ admission: 'pause' });
    await until(() => admissionState === 'pause', 'daemon update admission paused');
    const blocked = code(0, 'Admission paused by update');
    await assert.rejects(local.request(blocked), { code: 'daemon_updating' });
    assert.equal(row(blocked.id), undefined);
    assert.equal(count(blocked.id, 'provider'), 0);
    child!.send({ admission: 'resume' });
    await until(() => admissionState === 'resume', 'daemon update admission resumed');
    const oldControl = authority.revision;
    authority.transfer(observer);
    // Reclaiming the same device still creates a new control generation.
    authority.transfer(desktop);
    await expectRefused(grant, { id: uuidv7(), kind: 'permission', targetId: interrupted.id,
      approvalId: uuidv7(), decision: 'allow' }, 'control_refused', oldControl);
    await expectRefused(grant, { id: uuidv7(), kind: 'workspace-io', command: {
      repoId: repository, workerId: workers[0], operation: { action: 'terminalWrite', kind: 'shell', generation: uuidv7(), data: 'fixture' },
    } }, 'control_refused', oldControl);
    const probe = { id: uuidv7(), kind: 'repos' as const };
    await expectRefused({ ...grant, account: 'different' }, probe, 'session_refused');
    await expectRefused({ ...grant, device: 'different' }, probe, 'session_refused');
    await expectRefused({ ...grant, computer: 'different' }, probe, 'session_refused');
    await expectRefused({ ...grant, protocol: 999 }, probe, 'session_refused');
    await expectRefused({ ...grant, token: randomUUID() }, probe, 'session_refused');
    await expectRefused(grant, { ...code(0, 'Unscoped'), workerId: uuidv7() }, 'scope_refused');
    await expectRefused(reader, code(0, 'Observer cannot submit'), 'control_refused');
    clock = grant.expiresAt;
    await assert.rejects(local.request({ ...probe, id: uuidv7() }), { code: 'session_refused' });
    await expectRefused(grant, probe, 'session_refused');
    clock = 0;
    authority.revoke(desktop);
    await assert.rejects(local.request({ ...probe, id: uuidv7() }), { code: 'session_refused' });
    await expectRefused(grant, probe, 'session_refused');
    return {
      lanes, rounds, coldWorkbenchTurns: 1, ...stats, profiles: [cold.measurement, relayProfile.measurement, localProfile.measurement, jitter.measurement],
      recovery: report(marks.filter(mark => [lost.id, dropped.id, before.id, interrupted.id].includes(mark.id)), {}),
    };
  } catch (error) {
    console.error(JSON.stringify({ lanes, rounds, stats, marks: marks.map(({ id, stage, ms }) => ({ id, stage, ms: ms - performance.timeOrigin })) }));
    throw error;
  } finally {
    await Promise.allSettled(pending);
    local.close();
    relayClient?.close();
    observerClient?.close();
    for (const socket of sockets) socket.close();
    upstreamReady = false;
    upstream?.terminate();
    await stop();
    db?.close();
    await relay?.close();
    await bridge.close();
    rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const lanes = Number(process.argv[2] ?? 1);
  const rounds = Number(process.argv[3] ?? 10);
  assert.ok([1, 8].includes(lanes) && Number.isInteger(rounds) && rounds >= 1 && rounds <= 50);
  const environment = { node: process.version, sqlite: process.versions.sqlite, platform: platform(), arch: arch(),
    cpu: cpus()[0]?.model, revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    worktreeDirty: !!execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() };
  console.log(JSON.stringify({ environment, ...await run(lanes, rounds) }, null, 2));
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
