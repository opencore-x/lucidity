import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomClient, type RoomFrame } from '@lucidity/shared/room-client';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { uuidv7 } from 'uuidv7';
import type { ExecutorStreamEvent, LucidHarness } from '@lucidity/runtime';
import { encodeSession } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import type { Vault } from '../vault.js';
import { startRoomClient, type RelayStatus } from './client.js';
import { TurnLogStore } from '../turnLog.js';
import { RuntimeStore } from '../runtimeStore.js';
import { cancellationStatus, type StopAttribution } from '../coding/turnCancellation.js';
import { WorkAdmission } from '../updates/admission.js';
import { SpeechService } from '../speech/service.js';
import { createHash, randomUUID } from 'node:crypto';
import { AgentMessages } from '../coding/agentMessages.js';
import { createChatServer } from '../chat/server.js';
import type { VoiceCaptureReceipt, ProviderHealth } from '@lucidity/shared';
import { QUEUE_EMPTY_MARKER } from './turnQueue.js';

/** A turn-log store on a throwaway dir, cleaned up after the test file. */
function tmpTurnStore(): TurnLogStore {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-turns-int-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return new TurnLogStore({ dir });
}

/**
 * Drives the REAL daemon room client over an actual socket: a `ws` server stands
 * in for the hosted room + phone, sends a harness request, and asserts the
 * client dials with the `luc_` auth header and streams back the harness reply.
 * The harness is faked so no `claude -p` process is spawned.
 */

const rid = (n: number) =>
  `0190bd5e-6c3f-7abc-8def-${String(n).padStart(12, '0')}`;

test('local agent messages use the room queue and canonical provider session without a controller client', { timeout: 15000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const root = mkdtempSync(join(tmpdir(), 'agent-room-'));
  const repos = ['source', 'target'].map(id => {
    const path = join(root, id); mkdirSync(path);
    execFileSync('git', ['init', '-q', '-b', 'dev'], { cwd: path }); return { id, path };
  });
  const config = { ...baseConfig(port), repos, vaultPath: root };
  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  const workspaces = new WorkspaceRegistry(logs.runtime, () => repos);
  for (const repo of repos) {
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const,
      repoId: repo.id, mode: 'in-place' as const, prompt: 'Existing session', stream: true };
    logs.runtime.accept(request);
    logs.append(request.id, { type: 'done', text: 'Ready', sessionId: repo.id === 'source' ? encodeSession({ provider: 'codex', id: 'source' }) : 'claude-target' });
  }
  const roles: Array<string | null> = [];
  wss.on('connection', (_socket, request) => { roles.push(new URL(request.url!, 'http://fixture').searchParams.get('role')); });
  const owner = createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex');
  const agents = new AgentMessages({ store: logs.runtime, workspaces, account: () => owner,
    allowInPlace: () => true, enqueue: request => daemon.enqueueCode(request), cancel: id => daemon.cancelQueued(id) });
  // The request may only finish once the sender's wait is registered, so no timer decides the order.
  let waiting!: () => void;
  const waitStarted = new Promise<void>(resolve => { waiting = resolve; });
  const command_ = agents.command.bind(agents);
  agents.command = (input, signal) => {
    const result = command_(input, signal);
    if ((input as { action?: string }).action === 'await') waiting();
    return result;
  };
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const daemon = startRoomClient({ config, computerId: 'agent-fixture', harness: fakeHarness, vault: fakeVault,
    turnLogs: logs, workspaces, logger: () => {}, codeHandler: async (request, { send }) => {
      agents.validate({ ...request, kind: 'code' }); calls++;
      assert.equal(request.senderKind, 'agent'); assert.equal(request.resume, 'claude-target');
      assert.equal(request.agentMessage?.message, 'Please review.');
      await gate;
      send({ type: 'done', requestId: request.id, text: 'Review completed.', sessionId: request.resume });
    } });
  workspaces.linkAgentCompletions(agents.completions.bind(agents));
  const updates: unknown[] = [];
  const stopCompletions = agents.startCompletions(({ repoId, workerId, mode }, requestId) => {
    const update = { kind: 'control', requestId, accepted: true, historyScope: { kind: 'code', repoId, workerId, mode } };
    updates.push(update);
    daemon.push(update);
  });
  const http = createChatServer({ config, token: 'local-token', agents,
    executor: { name: 'unused', run: async () => { throw new Error('No Ask turn'); } } });
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  try {
    const sourceId = agents.sourceFor({ repoId: 'source', mode: 'in-place' })!;
    const targetId = agents.sourceFor({ repoId: 'target', mode: 'in-place' })!;
    let commands = 0;
    const command = async (body: object) => {
      commands++;
      const response = await fetch(`http://127.0.0.1:${(http.address() as any).port}/agents`, {
        method: 'POST', headers: { Authorization: 'Bearer local-token', 'X-Lucidity-Account': owner },
        body: JSON.stringify({ ...body, sourceId }),
      });
      assert.equal(response.status, 200); return response.json() as Promise<any>;
    };
    const directory = await command({ action: 'list' });
    const request = { action: 'send', targetId, requestId: directory.nextRequestId, message: 'Please review.' };
    await command(request);
    const pending = command({ action: 'await', requestId: request.requestId, timeoutMs: 1000 });
    await waitStarted;
    release();
    const reply = await pending;
    assert.equal(commands, 3, 'one discovery, one send and one wait; no status polling');
    assert.deepEqual(await command({ action: 'await', requestId: request.requestId }), reply, 'a later connection catches up from the durable receipt');
    assert.equal(reply.status, 'done', JSON.stringify(reply)); assert.equal(reply.reply, 'Review completed.');
    assert.equal((await command(request)).requestId, request.requestId);
    // The wait that returned the reply is the sender's copy: no reply turn follows it.
    for (let i = 0; i < 400 && logs.runtime.get('pending-agent-completion', request.requestId); i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(logs.runtime.get('pending-agent-completion', request.requestId), undefined);
    assert.equal(calls, 1);
    const history = await workspaces.command({ action: 'history', repoId: 'source', checkout: true });
    const completed = history.runs?.find(run => run.linkedCompletion?.handoffId === request.requestId);
    assert.match(String(completed?.frames[0]?.text), /Review completed\./);
    assert.deepEqual(updates, [{ kind: 'control', requestId: completed?.requestId, accepted: true,
      historyScope: { kind: 'code', repoId: 'source', workerId: undefined, mode: 'in-place' } }]);
    assert.ok(roles.every(role => role === 'daemon'), 'delivery never opens a phone/controller connection');
    daemon.stop(); assert.throws(() => daemon.enqueueCode(logs.runtime.command(request.requestId) as any), /stopping/);
  } finally {
    release();
    stopCompletions();
    daemon.stop(); await daemon.drain();
    http.closeAllConnections(); await new Promise<void>(r => http.close(() => r()));
    for (const client of wss.clients) client.terminate();
    await new Promise<void>(r => wss.close(() => r())); await new Promise<void>(r => server.close(() => r()));
    logs.runtime.close(); rmSync(root, { recursive: true, force: true });
  }
});

test('two UI clients share daemon history and resume its session after both disconnect', { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const root = mkdtempSync(join(tmpdir(), 'lucid-desktop-continuity-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.com');
  writeFileSync(join(repo, 'README'), 'fixture\n');
  git('add', '.'); git('commit', '-qm', 'fixture');
  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  const workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: 'repo', path: repo }], join(root, 'workers'));
  const calls: { id: string; resume?: string }[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let host: WebSocket | undefined;
  const views = new Set<WebSocket>();
  // This fixture isolates the daemon's queue/history. Controller authorization
  // is separately exercised against the actual API relay in its socket suite.
  wss.on('connection', (socket, req) => {
    if (new URL(req.url!, 'http://fixture').searchParams.get('role') === 'daemon') {
      host = socket;
      socket.on('message', (raw) => { for (const view of views) if (view.readyState === WebSocket.OPEN) view.send(raw.toString()); });
    } else {
      views.add(socket);
      socket.on('close', () => views.delete(socket));
      socket.on('message', (raw) => host?.send(raw.toString()));
      socket.send(JSON.stringify({ type: 'presence', daemonConnected: true, readOnly: false }));
    }
  });
  const daemon = startRoomClient({
    computerId: 'continuity-fixture', config: { ...baseConfig(port), repos: [{ id: 'repo', path: repo }] },
    harness: fakeHarness, vault: fakeVault, turnLogs: logs, workspaces, logger: () => {},
    async codeHandler(req, { send }) {
      calls.push({ id: req.id, resume: req.resume });
      send({ type: 'delta', requestId: req.id, text: 'Working on the paired computer' });
      if (calls.length === 1) await gate;
      send({ type: 'done', requestId: req.id, text: 'Finished', sessionId: 'same-provider-session' });
    },
  });
  const view = (deviceId: string) => new RoomClient({
    url: `ws://127.0.0.1:${port}/api/room`, deviceId, requestId: uuidv7, retryMs: 10,
    socket: (url) => new WebSocket(url),
  });
  const mobile = view('mobile'), desktop = view('desktop');
  const received: RoomFrame[] = [];
  desktop.subscribe((event) => { if (event.type === 'frame') received.push(event.frame); });
  const until = async (condition: () => boolean) => {
    for (let i = 0; i < 300; i++) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('Timed out waiting for continuity');
  };
  try {
    await until(() => Boolean(host));
    mobile.start(); desktop.start();
    await until(() => Boolean(mobile.presence && desktop.presence));
    const first = uuidv7();
    mobile.send({ id: first, kind: 'code', repoId: 'repo', mode: 'in-place', prompt: 'Start on mobile', stream: true });
    await until(() => calls.length === 1);
    const history = await desktop.request({ id: uuidv7(), kind: 'workspaces', command: { action: 'history', repoId: 'repo', checkout: true } });
    assert.equal(history.kind, 'workspaces');
    if (history.kind !== 'workspaces') assert.fail('Expected workspace history');
    assert.equal(history.snapshot.runs?.[0]?.prompt, 'Start on mobile');
    assert.equal(history.snapshot.runs?.[0]?.terminated, false);
    desktop.watchTurn(first, logs.read(first).maxSeq);
    mobile.close(); desktop.close();
    release();
    await until(() => logs.read(first).terminated);
    assert.equal(calls.length, 1, 'closing both UI clients does not cancel or restart inference');
    desktop.start();
    await until(() => Boolean(desktop.presence));
    const recovered = await desktop.request({ id: uuidv7(), kind: 'workspaces', command: { action: 'history', repoId: 'repo', checkout: true } });
    assert.equal(recovered.kind, 'workspaces');
    if (recovered.kind !== 'workspaces') assert.fail('Expected recovered history');
    assert.equal(recovered.snapshot.runs?.[0]?.frames.at(-1)?.text, 'Finished');
    assert.equal(recovered.snapshot.checkout?.resume, 'same-provider-session');
    const second = uuidv7();
    desktop.send({ id: second, kind: 'code', repoId: 'repo', mode: 'in-place', prompt: 'Continue on desktop', stream: true });
    await until(() => logs.read(second).terminated);
    assert.deepEqual(calls, [{ id: first, resume: undefined }, { id: second, resume: 'same-provider-session' }]);
    // Durable completion precedes delivery through the relay and client socket.
    await until(() => received.some((frame) => frame.requestId === second && frame.type === 'done'));
  } finally {
    release(); mobile.close(); desktop.close(); daemon.stop();
    await daemon.drain();
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    logs.runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('compaction is sequenced before delivery and restored during an active turn after reconnect', { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const store = tmpTurnStore();
  const live: RoomFrame[] = [], replay: RoomFrame[] = [];
  let connections = 0, executions = 0;
  let firstSocket: WebSocket;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void, restored!: () => void, completed!: () => void;
  const start = new Promise<void>(resolve => { started = resolve; });
  const restore = new Promise<void>(resolve => { restored = resolve; });
  const complete = new Promise<void>(resolve => { completed = resolve; });
  wss.on('connection', ws => {
    const first = ++connections === 1;
    if (first) firstSocket = ws;
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString());
      if (frame.requestId !== rid(904)) return;
      if (frame.type === 'compaction') {
        (first ? live : replay).push(frame);
        if (frame.phase === 'start') (first ? started : restored)();
      }
      if (frame.type === 'done') completed();
    });
    ws.send(JSON.stringify(first
      ? { id: rid(904), kind: 'code', repoId: 'fixture', prompt: 'Continue', stream: true }
      : { id: rid(905), kind: 'pull', targetId: rid(904), sinceSeq: 0 }));
  });
  const client = startRoomClient({
    computerId: 'compaction-fixture', config: baseConfig(port), harness: fakeHarness,
    vault: fakeVault, turnLogs: store, logger: () => {},
    async codeHandler(req, { send }) {
      executions++;
      send({ type: 'compaction', requestId: req.id, phase: 'start' });
      await gate;
      send({ type: 'compaction', requestId: req.id, phase: 'end' });
      send({ type: 'done', requestId: req.id, text: 'Finished.' });
    },
  });
  try {
    await start;
    assert.ok(Number.isInteger(live[0]?.seq), 'desktop requires a sequenced compaction event');
    assert.deepEqual(store.read(rid(904)).frames.filter(frame => frame.type === 'compaction'), live);
    assert.equal(store.read(rid(904)).terminated, false);
    firstSocket!.terminate();
    await restore;
    assert.deepEqual(replay, live, 'reopening during compaction restores the same active status');
    release();
    await complete;
    assert.equal(executions, 1, 'reconnection never starts another turn');
    assert.deepEqual(replay.map(frame => frame.phase), ['start', 'end']);
    assert.ok(Number(replay[1]?.seq) > Number(replay[0]?.seq));
    assert.deepEqual(store.read(rid(904)).frames.filter(frame => frame.type === 'compaction'), replay);
  } finally {
    release(); client.stop(); await client.drain();
    for (const socket of wss.clients) socket.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('a dial that stalls before the upgrade reply is dropped and dialed again', { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const upgrade = server.listeners('upgrade')[0] as (...args: unknown[]) => void;
  server.removeAllListeners('upgrade');
  let dials = 0;
  const stalled: Array<{ destroy(): void }> = [];
  server.on('upgrade', (request, socket, head) => {
    if (++dials === 1) { stalled.push(socket); return; }
    upgrade.call(server, request, socket, head);
  });
  const connected = new Promise<void>(resolve => { wss.on('connection', () => resolve()); });
  const logs: string[] = [];
  const client = startRoomClient({
    computerId: 'stalled-dial-fixture', config: baseConfig(port), harness: fakeHarness,
    vault: fakeVault, turnLogs: tmpTurnStore(), logger: message => { logs.push(message); }, handshakeTimeoutMs: 200,
  });
  try {
    await connected;
    assert.equal(dials, 2);
    assert.ok(logs.some(line => line.includes('handshake has timed out')), logs.join('\n'));
  } finally {
    client.stop(); await client.drain();
    for (const socket of stalled) socket.destroy();
    for (const socket of wss.clients) socket.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('a provider retry is logged and sequenced like any other frame', { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const store = tmpTurnStore();
  const received: RoomFrame[] = [];
  let finished!: () => void;
  const done = new Promise<void>(resolve => { finished = resolve; });
  wss.on('connection', ws => {
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString());
      if (frame.requestId !== rid(906)) return;
      if (frame.type === 'retry') received.push(frame);
      if (frame.type === 'done') finished();
    });
    ws.send(JSON.stringify({ id: rid(906), kind: 'code', repoId: 'fixture', prompt: 'Continue', stream: true }));
  });
  const client = startRoomClient({
    computerId: 'retry-fixture', config: baseConfig(port), harness: fakeHarness,
    vault: fakeVault, turnLogs: store, logger: () => {},
    async codeHandler(req, { send }) {
      send({ type: 'retry', requestId: req.id, attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' });
      send({ type: 'done', requestId: req.id, text: 'Finished.' });
    },
  });
  try {
    await done;
    assert.equal(received.length, 1);
    assert.ok(Number.isInteger(received[0]?.seq), 'desktop only keeps frames that carry a sequence number');
    assert.deepEqual(store.read(rid(906)).frames.filter(frame => frame.type === 'retry'), received);
  } finally {
    client.stop(); await client.drain();
    for (const socket of wss.clients) socket.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('coding attachments are saved before delivery and replay after reconnect', { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const store = tmpTurnStore();
  const artifacts = [
    { id: 'a'.repeat(64), path: 'Artifacts/test/image.png', name: 'image.png', mediaType: 'image/png', size: 10, caption: 'PNG test' },
    { id: 'b'.repeat(64), path: 'Artifacts/test/report.pdf', name: 'report.pdf', mediaType: 'application/pdf', size: 20, caption: 'PDF test' },
  ];
  const live: Record<string, unknown>[] = [], replay: Record<string, unknown>[] = [];
  let connections = 0, executions = 0;
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  wss.on('connection', ws => {
    const first = ++connections === 1;
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString());
      if (frame.requestId !== rid(902)) return;
      if (frame.type === 'artifact') (first ? live : replay).push(frame);
      if (frame.type === 'done') {
        if (first) ws.terminate();
        else finish();
      }
    });
    ws.send(JSON.stringify(first
      ? { id: rid(902), kind: 'code', repoId: 'fixture', prompt: 'Attach PNG and PDF', stream: true }
      : { id: rid(903), kind: 'pull', targetId: rid(902), sinceSeq: 0 }));
  });
  const client = startRoomClient({
    computerId: 'attachment-fixture', config: baseConfig(port), harness: fakeHarness,
    vault: fakeVault, turnLogs: store, logger: () => {},
    async codeHandler(req, { send }) {
      executions++;
      for (const artifact of artifacts) send({ type: 'artifact', requestId: req.id, artifact });
      send({ type: 'done', requestId: req.id, text: 'Attached both files.' });
    },
  });
  try {
    await finished;
    assert.equal(executions, 1, 'reopening the chat never reruns the file saves');
    assert.deepEqual(live.map(frame => frame.artifact), artifacts);
    assert.ok(live.every(frame => Number.isInteger(frame.seq)), 'live attachments carry durable sequence numbers');
    assert.ok(Number(live[1]!.seq) > Number(live[0]!.seq));
    assert.deepEqual(store.read(rid(902)).frames.filter(frame => frame.type === 'artifact'), live);
    assert.deepEqual(replay, live, 'reconnected phone receives the same saved references and sequence numbers');
  } finally {
    client.stop();
    await client.drain();
    wss.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

const shutdownCases: { name: string; bySignal?: boolean; first?: 'owner' | 'orchestrator';
  buffered?: boolean; storageFailure?: boolean; ask?: boolean }[] = [
  { name: 'explicit stop' },
  { name: 'abort-triggered stop', bySignal: true },
  { name: 'prior owner stop', first: 'owner', bySignal: true },
  { name: 'prior Orchestrator stop', first: 'orchestrator' },
  { name: 'buffered Code result', buffered: true },
  { name: 'unwritable stop record', storageFailure: true },
  { name: 'active Ask', ask: true },
];
for (const scenario of shutdownCases) {
  test(`room shutdown preserves cancellation receipts with ${scenario.name}`, { timeout: 10000 }, async () => {
    const { server, wss, port } = await startTestServer();
    const store = tmpTurnStore();
    const shutdown = new AbortController();
    const id = rid(901);
    const reason = 'Pause fixture work';
    const attribution: StopAttribution | undefined = scenario.buffered || scenario.storageFailure || scenario.ask ? undefined
      : scenario.first === 'orchestrator' ? { actor: scenario.first, reason } : { actor: scenario.first ?? 'system' };
    let release!: () => void;
    const cleanup = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const running = new Promise<void>((resolve) => { started = resolve; });
    let aborted!: () => void;
    const interrupted = new Promise<void>((resolve) => { aborted = resolve; });
    let peer!: WebSocket;
    wss.on('connection', (ws) => {
      peer = ws;
      ws.send(JSON.stringify({ id, ...(scenario.ask ? { kind: 'ask' } : { kind: 'code', repoId: 'fixture' }),
        prompt: 'work', stream: true }));
    });
    const harness: LucidHarness = { ...fakeHarness, async *askStream({ signal }) {
      signal!.addEventListener('abort', aborted, { once: true });
      started();
      await cleanup;
    } };
    const client = startRoomClient({
      computerId: 'shutdown-fixture', config: baseConfig(port), harness,
      vault: fakeVault, turnLogs: store, logger: () => {}, signal: shutdown.signal,
      async codeHandler(req, ctx) {
        ctx.signal!.addEventListener('abort', aborted, { once: true });
        if (scenario.buffered) ctx.send({ type: 'done', requestId: req.id, text: 'Saved result' });
        started();
        await cleanup;
      },
    });
    try {
      await running;
      const unrelated = rid(912);
      store.runtime.accept({ id: unrelated, kind: 'code', repoId: 'fixture', prompt: 'queued', senderKind: 'human' });
      if (scenario.first === 'owner') {
        peer.send(JSON.stringify({ id: rid(913), kind: 'cancel', targetId: id }));
        await interrupted;
      } else if (scenario.first === 'orchestrator') {
        assert.equal(client.stopActiveAgentTurn(id, { actor: 'orchestrator', reason }), true);
        await interrupted;
      }
      const set = store.runtime.set;
      let writeFailed = false;
      if (scenario.storageFailure) store.runtime.set = () => {
        writeFailed = true;
        throw new Error('Fixture could not persist attribution');
      };
      try {
        if (!scenario.bySignal) client.stop(); // Daemon cleanup stops the room before aborting its parent signal.
        shutdown.abort();
      } finally { store.runtime.set = set; }
      await interrupted;
      assert.equal(writeFailed, !!scenario.storageFailure);
      let drained = false;
      const drain = client.drain().then(() => { drained = true; });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(drained, false);
      assert.equal(store.read(id).terminated, false);
      assert.deepEqual(cancellationStatus(store.runtime, id), attribution && { phase: 'requested', ...attribution });
      assert.equal(cancellationStatus(store.runtime, unrelated), undefined);
      release();
      await drain;
      const reopened = new RuntimeStore(join(store.queueDirectory(), '..', 'runtime.sqlite'));
      try {
        assert.equal(reopened.terminal(id)?.type, scenario.buffered ? 'done' : 'cancelled');
        if (scenario.buffered) assert.equal(reopened.terminal(id)?.text, 'Saved result');
        assert.deepEqual(cancellationStatus(reopened, id), scenario.buffered ? undefined
          : { phase: 'stopped', ...(attribution ?? { actor: 'unknown' }) });
      } finally { reopened.close(); }
      assert.equal(drained, true);
    } finally {
      release();
      client.stop();
      await client.drain();
      store.runtime.close();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}

test(
  'Watch capture accepts once, completes while disconnected and recovers its result on reconnect',
  { timeout: 10000 },
  async () => {
    const { server, wss, port } = await startTestServer();
    const capturesDir = mkdtempSync(join(tmpdir(), 'watch-room-captures-'));
    const captureId = randomUUID(),
      credentialId = randomUUID();
    const capture = {
      kind: 'voice-capture',
      id: rid(810),
      captureId,
      credentialId,
      audio: { format: 'm4a', base64: Buffer.from('test').toString('base64') },
    };
    let actions = 0,
      connected = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const speech = new SpeechService(
      [
        {
          models: [{ id: 'fixture', label: 'fixture', description: '' }],
          availability: () => ({ available: true }),
          dispose() {},
          async transcribe() {
            await gate;
            return { text: 'Add a task to buy milk', durationSeconds: 1 };
          },
        },
      ],
      () => 'fixture',
    );
    let resolveDone!: (value: VoiceCaptureReceipt) => void;
    const done = new Promise<VoiceCaptureReceipt>((resolve) => {
      resolveDone = resolve;
    });
    wss.on('connection', (ws) => {
      connected++;
      const first = connected === 1;
      ws.on('message', (raw) => {
        const response = JSON.parse(raw.toString());
        if (response.kind !== 'voice-capture') return;
        if (first) {
          assert.equal(response.receipt.state, 'queued');
          ws.terminate();
          release();
        } else if (response.receipt?.state === 'done')
          resolveDone(response.receipt);
        else
          setTimeout(
            () =>
              ws.readyState === 1 &&
              ws.send(
                JSON.stringify({
                  id: rid(813),
                  kind: 'voice-capture-status',
                  credentialId,
                  captureId,
                }),
              ),
            20,
          );
      });
      ws.send(JSON.stringify(first ? capture : { ...capture, id: rid(811) }));
    });
    const client = startRoomClient({
      computerId: 'watch-fixture',
      config: baseConfig(port),
      vault: fakeVault,
      turnLogs: tmpTurnStore(),
      capturesDir,
      speech,
      harness: {
        ...fakeHarness,
        async ask(input) {
          assert.equal(input.prompt, 'Add a task to buy milk');
          assert.equal(input.onApproval, undefined);
          actions++;
          return { text: 'Added: Buy milk' };
        },
      },
      logger: () => {},
    });
    try {
      const result = await done;
      assert.equal(result.result, 'Added: Buy milk');
      assert.equal(actions, 1);
      assert.ok(connected >= 2);
    } finally {
      client.stop();
      speech.dispose();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(capturesDir, { recursive: true, force: true });
    }
  },
);

test(
  'real daemon socket: acknowledged follow-ups finish with the phone disconnected',
  { timeout: 10000 },
  async () => {
    const { server, wss, port } = await startTestServer();
    const store = tmpTurnStore();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: { id: string; resume?: string }[] = [];
    let queued!: () => void;
    const receipt = new Promise<void>((resolve) => {
      queued = resolve;
    });
    let phone!: WebSocket;
    const connected = new Promise<void>((resolve) =>
      wss.once('connection', (ws) => {
        phone = ws;
        ws.on('message', (raw) => {
          const frame = JSON.parse(raw.toString());
          if (
            frame.type === 'queue_state' &&
            frame.requestId === rid(903) &&
            frame.state === 'queued'
          )
            queued();
        });
        resolve();
      }),
    );
    const client = startRoomClient({
      computerId: 'queue-fixture',
      config: baseConfig(port),
      harness: fakeHarness,
      vault: fakeVault,
      turnLogs: store,
      logger: () => {},
      codeHandler: async (req, { send }) => {
        if (req.prompt !== QUEUE_EMPTY_MARKER) calls.push({ id: req.id, resume: req.resume });
        if (req.id === rid(901)) await gate;
        send({
          type: 'done',
          requestId: req.id,
          text: `Finished ${req.id}`,
          sessionId: `session-${req.id}`,
        });
      },
    });
    try {
      await connected;
      for (let n = 901; n <= 903; n++)
        phone.send(
          JSON.stringify({
            id: rid(n),
            kind: 'code',
            repoId: 'repo',
            prompt: `change ${n}`,
            queue: true,
            stream: true,
            ...(n > 901 ? { afterRequestId: rid(n - 1) } : {}),
          }),
        );
      await receipt;
      phone.terminate();
      release();
      for (let i = 0; i < 200 && !store.read(rid(903)).terminated; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.ok(
        store.read(rid(903)).terminated,
        'third turn finished without a phone callback',
      );
      assert.deepEqual(calls, [
        { id: rid(901), resume: undefined },
        { id: rid(902), resume: `session-${rid(901)}` },
        { id: rid(903), resume: `session-${rid(902)}` },
      ]);
      assert.equal(
        store.read(rid(903)).frames.at(-1)?.type,
        'done',
        'result is available for a later pull',
      );
    } finally {
      release();
      client.stop();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

const baseConfig = (port: number): DaemonConfig => ({
  apiKey: 'luc_test',
  apiUrl: `http://127.0.0.1:${port}`,
  machineName: 'Test Machine',
  briefingTime: '08:00',
  chatModel: 'haiku',
  chatEffort: 'low',
  codeModel: 'opus',
  codeEffort: 'high',
  delivery: 'stdout',
  vaultPath: '/tmp/lucid-nonexistent-vault',
  reflect: false,
  chatPort: 4849,
  weeklyReview: false,
  weeklyReviewDay: 0,
  weeklyReviewTime: '18:00',
  repos: [],
  repoRoots: [],
  allowInPlace: true,
  capabilities: { tasks: false, memory: false, connected: false, automations: true },
  agentMode: 'off',
  shellCwd: '/tmp/lucid-nonexistent-projects',
});

const fakeVault: Vault = {
  path: '',
  readPersona: () => 'persona',
  readMemoryFacts: () => [],
  writeMemoryFacts: () => {},
  writeSessionLog: () => {},
};

const fakeHarness: LucidHarness = {
  ask: async () => ({ text: 'PONG', sessionId: 'sess-1' }),
  askStream: async function* () {},
  briefing: async () => ({ text: 'brief' }),
  attentionBoard: async () => ({ boards: [{ text: 'board' }] }),
  briefingStream: async function* () {},
  journal: async () => ({ entries: [] }),
};

function startTestServer(): Promise<{
  server: Server;
  wss: WebSocketServer;
  port: number;
}> {
  return new Promise((resolve) => {
    // 404 non-upgrade requests fast so the client's best-effort context fetch
    // (GET /api/users/me) fails immediately instead of hanging.
    const server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const wss = new WebSocketServer({ server });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        wss,
        port: typeof addr === 'object' && addr ? addr.port : 0,
      });
    });
  });
}

test(
  'daemon client dials with auth, and an ask round-trips back as an AskResponse',
  { timeout: 5000 },
  async () => {
    const { server, wss, port } = await startTestServer();

    const gotResponse = new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        wss.on('connection', (ws: WebSocket, req) => {
          try {
            assert.equal(req.headers.authorization, 'Bearer luc_test');
            assert.ok(req.url?.includes('role=daemon'));
          } catch (err) {
            reject(err);
            return;
          }
          ws.on('message', (data) => {
            const msg = JSON.parse(data.toString()) as Record<string, unknown>;
            if (msg.kind === 'ask') resolve(msg);
          });
          ws.send(JSON.stringify({ id: rid(1), kind: 'ask', prompt: 'ping' }));
        });
      },
    );

    const client = startRoomClient({
      computerId: 'fixture-computer',
      config: baseConfig(port),
      harness: fakeHarness,
      vault: fakeVault,
      logger: () => {},
      turnLogs: tmpTurnStore(),
    });

    try {
      const response = await gotResponse;
      assert.equal(response.requestId, rid(1));
      assert.equal(response.text, 'PONG');
      assert.equal(response.sessionId, 'sess-1');
    } finally {
      client.stop();
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  },
);

test(
  'streamed frames carry a daemon-stamped seq, and a pull replays them',
  { timeout: 5000 },
  async () => {
    const { server, wss, port } = await startTestServer();
    const store = tmpTurnStore();

    const streamHarness: LucidHarness = {
      ...fakeHarness,
      askStream: async function* () {
        yield { type: 'delta', text: 'he' } as ExecutorStreamEvent;
        yield { type: 'delta', text: 'llo' } as ExecutorStreamEvent;
        yield {
          type: 'done',
          text: 'hello',
          sessionId: 's2',
        } as ExecutorStreamEvent;
      },
    };

    // The original live frames, a full pull and one suffix under the same ID.
    const frames: Record<string, unknown>[] = [];
    wss.on('connection', (ws: WebSocket) => {
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.requestId !== rid(1)) return;
        frames.push(msg);
        // The live turn is logged once its `done` lands → pull it back from scratch.
        if (msg.type === 'done' && frames.length === 4) {
          ws.send(
            JSON.stringify({
              id: rid(2),
              kind: 'pull',
              targetId: rid(1),
              sinceSeq: 0,
            }),
          );
        }
        if (msg.type === 'done' && frames.length === 8) {
          ws.send(JSON.stringify({ id: rid(3), kind: 'pull', targetId: rid(1), sinceSeq: 3 }));
        }
      });
      ws.send(
        JSON.stringify({ id: rid(1), kind: 'ask', prompt: 'hi', stream: true }),
      );
    });

    const client = startRoomClient({
      computerId: 'fixture-computer',
      config: baseConfig(port),
      harness: streamHarness,
      vault: fakeVault,
      logger: () => {},
      turnLogs: store,
    });
    try {
      // Wait for live delivery, full replay and the terminal-only suffix.
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(
          () => reject(new Error('timeout waiting for stream + replay')),
          4000,
        );
        const iv = setInterval(() => {
          if (frames.length >= 9) {
            clearInterval(iv);
            clearTimeout(t);
            resolve();
          }
        }, 10);
      });

      const first4 = frames.slice(0, 4);
      const replay4 = frames.slice(4, 8);
      assert.deepEqual(
        first4.map((f) => [f.type, f.seq]),
        [
          ['accepted', 1],
          ['delta', 2],
          ['delta', 3],
          ['done', 4],
        ],
        'live frames are stamped with a monotonic seq starting at 1',
      );
      assert.deepEqual(
        replay4,
        first4,
        'a pull replays the logged frames verbatim, same seqs',
      );
      assert.deepEqual(frames.slice(8), first4.slice(3));
    } finally {
      client.stop();
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  },
);

test(
  "an in-flight turn's tail is captured across a socket drop + reconnect (dead-closure fix)",
  { timeout: 8000 },
  async () => {
    // The turn starts on socket A, A drops mid-stream, the daemon reconnects on socket B,
    // and the turn finishes. The tail must NOT be lost to the dead socket-A closure: the
    // turn keeps running, and every frame is written to the durable log (with a monotonic
    // seq across the swap) so the phone can pull it. (Live delivery to B is best-effort and
    // racy against B reaching OPEN — the WAL is the guarantee we assert.)
    const { server, wss, port } = await startTestServer();
    const store = tmpTurnStore();

    let releaseGate!: () => void;
    const gate = new Promise<void>((r) => (releaseGate = r));

    const gatedHarness: LucidHarness = {
      ...fakeHarness,
      askStream: async function* () {
        yield { type: 'delta', text: 'first' } as ExecutorStreamEvent;
        await gate; // pause mid-turn until the daemon has reconnected on a NEW socket
        yield { type: 'delta', text: 'second' } as ExecutorStreamEvent;
        yield { type: 'done', text: 'firstsecond' } as ExecutorStreamEvent;
      },
    };

    let connCount = 0;
    wss.on('connection', (ws: WebSocket) => {
      connCount++;
      const which = connCount;
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        // Drop socket A right after its first delta lands → forces a reconnect.
        if (which === 1 && msg.type === 'delta') ws.close();
      });
      if (which === 1) {
        ws.send(
          JSON.stringify({
            id: rid(1),
            kind: 'ask',
            prompt: 'hi',
            stream: true,
          }),
        );
      } else {
        releaseGate(); // the daemon reconnected → let the paused turn finish
      }
    });

    const client = startRoomClient({
      computerId: 'fixture-computer',
      config: baseConfig(port),
      harness: gatedHarness,
      vault: fakeVault,
      logger: () => {},
      turnLogs: store,
    });
    try {
      // Wait until the turn terminated in the log — i.e. its tail was captured despite the
      // socket A → B swap.
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(
          () => reject(new Error('turn never terminated in the log')),
          6000,
        );
        const iv = setInterval(() => {
          if (store.read(rid(1)).terminated) {
            clearInterval(iv);
            clearTimeout(t);
            resolve();
          }
        }, 20);
      });
      assert.ok(connCount >= 2, 'the daemon reconnected on a second socket');
      assert.deepEqual(
        store.read(rid(1)).frames.map((f) => [f.type, f.text, f.seq]),
        [
          ['accepted', undefined, 1],
          ['delta', 'first', 2],
          ['delta', 'second', 3],
          ['done', 'firstsecond', 4],
        ],
        'the full turn — including the tail produced after the reconnect — is in the log with a monotonic seq',
      );
    } finally {
      client.stop();
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  },
);

test(
  'a phone incident frame round-trips into a real bundle on disk + an ack (#314)',
  { timeout: 5000 },
  async () => {
    const { server, wss, port } = await startTestServer();
    const store = tmpTurnStore();
    const incidentsDir = mkdtempSync(join(tmpdir(), 'lucid-incidents-int-'));
    after(() => rmSync(incidentsDir, { recursive: true, force: true }));

    // The daemon really ran rid(1) to completion (seq 1..3, terminal done) — so the phone's
    // "lost at seq 1" for it is an inbound-loss, and rid(2) with no log is an outbound-loss.
    store.append(rid(1), { type: 'delta', requestId: rid(1), text: 'he' });
    store.append(rid(1), { type: 'delta', requestId: rid(1), text: 'llo' });
    store.append(rid(1), { type: 'done', requestId: rid(1), text: 'hello' });

    const gotAck = new Promise<Record<string, unknown>>((resolve) => {
      wss.on('connection', (ws: WebSocket) => {
        ws.on('message', (data) => {
          const msg = JSON.parse(data.toString()) as Record<string, unknown>;
          if (msg.kind === 'incident') resolve(msg);
        });
        // The phone ships its ledger + a snapshot that's open-but-daemonless (WRONG_ROOM).
        ws.send(
          JSON.stringify({
            id: rid(9),
            kind: 'incident',
            reason: 'integration test',
            ledger: [
              {
                requestId: rid(1),
                kind: 'ask',
                startedAt: 1000,
                state: 'lost',
                seq: 1,
              },
              {
                requestId: rid(2),
                kind: 'code',
                startedAt: 2000,
                state: 'lost',
                staleSend: true,
                transport: 'outbox',
              },
            ],
            snapshot: { status: 'open', daemonConnected: false, pongsSeen: 4 },
            diag: [{ at: 5, kind: 'stale-send', requestId: rid(2) }],
          }),
        );
      });
    });

    const client = startRoomClient({
      computerId: 'fixture-computer',
      config: baseConfig(port),
      harness: fakeHarness,
      vault: fakeVault,
      logger: () => {},
      turnLogs: store,
      incidentsDir,
    });

    try {
      const ack = await gotAck;
      assert.equal(ack.requestId, rid(9));
      assert.equal(ack.written, true);
      assert.match(String(ack.summary), /inbound-loss/);
      assert.match(String(ack.summary), /WRONG_ROOM/); // the detector enriched the class

      // A real bundle file landed, and re-reading it (as Claude/the hook would) shows the join.
      const files = readdirSync(incidentsDir).filter((f) =>
        f.endsWith('.json'),
      );
      assert.equal(files.length, 1);
      const bundle = JSON.parse(
        readFileSync(join(incidentsDir, files[0]!), 'utf8'),
      );
      assert.equal(bundle.class, 'inbound-loss');
      assert.equal(bundle.requestId, rid(1));
      assert.ok(
        bundle.findings.some(
          (f: { invariant: string }) => f.invariant === 'WRONG_ROOM',
        ),
      );
      const inbound = bundle.turns.find(
        (t: { requestId: string }) => t.requestId === rid(1),
      );
      assert.equal(inbound.class, 'inbound-loss');
      assert.equal(inbound.daemon.maxSeq, 3);
      assert.equal(inbound.daemon.terminated, true);
    } finally {
      client.stop();
      wss.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  },
);


for (const outcome of ['ready', 'cancel', 'unavailable'] as const) test(`restored queue waits for provider discovery: ${outcome}`, { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const store = tmpTurnStore(), admission = new WorkAdmission();
  const request = { id: rid(1390), kind: 'code' as const, senderKind: 'human' as const, repoId: 'fixture', prompt: 'saved work',
    resume: encodeSession({ provider: 'codex', id: 'saved-session' }), queue: true, stream: true };
  store.runtime.accept(request, { request, state: 'queued' });
  let health: ProviderHealth = { auth: 'unknown', allowance: 'unknown' };
  const listeners = new Set<() => void>();
  let finish!: () => void, started = false, calls = 0;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const notify = () => { for (const listener of listeners) listener(); };
  let socket: WebSocket | undefined;
  wss.on('connection', ws => { socket = ws; });
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 500 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(check());
  };
  const client = startRoomClient({
    admission, computerId: 'provider-queue-fixture',
    config: { ...baseConfig(port), repos: [{ id: 'fixture', path: '/tmp/fixture' }] },
    harness: fakeHarness, vault: fakeVault, turnLogs: store, logger: () => {},
    providerHealth: () => ({ claude: { auth: 'login_required', allowance: 'unknown' }, codex: health }),
    onProviderHealth: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async models(provider) {
      if (provider !== 'codex') return [];
      started = true; health = { auth: 'checking', allowance: 'unknown' }; notify();
      await gate;
      health = outcome === 'unavailable'
        ? { auth: 'unknown', allowance: 'unknown', problem: 'unavailable', checkedAt: new Date().toISOString() }
        : { auth: 'authenticated', allowance: 'unknown', checkedAt: new Date().toISOString() };
      notify(); return [];
    },
    async codeHandler(req, ctx) {
      calls++; assert.equal(req.resume, request.resume);
      ctx.send({ type: 'done', requestId: req.id, text: 'completed', sessionId: request.resume });
    },
  });
  try {
    await until(() => !!socket);
    admission.resume();
    await until(() => started);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(store.read(request.id).terminated, false, 'discovery must not reject previously accepted work');
    assert.equal(calls, 0);
    assert.equal(store.read(request.id).frames.some(frame => frame.type === 'queue_state' && frame.state === 'running'), false);
    if (outcome === 'cancel') {
      socket!.send(JSON.stringify({ id: rid(1391), kind: 'queue-control', targetId: request.id, action: 'cancel' }));
      await until(() => store.read(request.id).terminated);
      assert.equal(store.read(request.id).frames.at(-1)?.type, 'cancelled');
    }
    finish();
    await until(() => store.read(request.id).terminated);
    await admission.pause();
    assert.equal(calls, outcome === 'ready' ? 1 : 0);
    assert.equal(store.read(request.id).frames.at(-1)?.type, outcome === 'ready' ? 'done' : outcome === 'cancel' ? 'cancelled' : 'error');
  } finally {
    finish(); client.stop(); await client.drain();
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('room update drain preserves queued turns and refuses new execution over the socket', { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const store = tmpTurnStore(), admission = new WorkAdmission();
  admission.resume();
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const started = deferred(), finish = deferred(), accepted = deferred(), rejected = deferred(), completed = deferred();
  const calls: string[] = [];
  let socket!: WebSocket;
  wss.on('connection', (ws) => {
    socket = ws;
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString());
      if (frame.requestId === rid(1401) && frame.state === 'queued') accepted.resolve();
      if (frame.requestId === rid(1402) && frame.code === 'daemon_updating') rejected.resolve();
      if (frame.requestId === rid(1401) && frame.type === 'done') completed.resolve();
    });
    ws.send(JSON.stringify({ id: rid(1400), kind: 'code', repoId: 'fixture', prompt: 'first', queue: true, stream: true }));
    ws.send(JSON.stringify({ id: rid(1401), kind: 'code', repoId: 'fixture', prompt: 'follow up', queue: true, stream: true, afterRequestId: rid(1400) }));
  });
  const client = startRoomClient({
    admission, computerId: 'update-fixture', config: baseConfig(port), harness: fakeHarness,
    vault: fakeVault, turnLogs: store, logger: () => {},
    async codeHandler(req, ctx) {
      if (req.prompt !== QUEUE_EMPTY_MARKER) calls.push(req.id);
      if (req.id === rid(1400)) { started.resolve(); await finish.promise; }
      assert.equal(ctx.signal?.aborted, false);
      ctx.send({ type: 'done', requestId: req.id, text: 'completed', sessionId: 'saved-session' });
    },
  });
  try {
    await Promise.all([started.promise, accepted.promise]);
    const drain = admission.pause();
    socket.send(JSON.stringify({ id: rid(1402), kind: 'code', repoId: 'fixture', prompt: 'new work', queue: true }));
    await rejected.promise;
    finish.resolve();
    await drain;
    assert.deepEqual(calls, [rid(1400)]);
    assert.equal(store.read(rid(1400)).terminated, true);
    assert.equal(store.read(rid(1401)).terminated, false);
    assert.equal(store.read(rid(1402)).frames.length, 0);
    admission.resume();
    await completed.promise;
    await admission.pause();
    assert.deepEqual(calls, [rid(1400), rid(1401)]);
  } finally {
    finish.resolve(); client.stop(); await client.drain(); wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


for (const managed of [false, true]) test(`${managed ? 'managed' : 'development'} readiness requires a matching relay probe and is lost on disconnect`, { timeout: 10000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const states: boolean[] = [], probes: Record<string, unknown>[] = [];
  const advertisedModes: unknown[] = [];
  const config = baseConfig(port);
  let relay: RelayStatus = 'initializing';
  const health = createChatServer({ config, token: 'test', relayStatus: () => relay,
    executor: { name: 'unused', run: async () => { throw new Error('No inference'); } } });
  await new Promise<void>(resolve => health.listen(0, '127.0.0.1', resolve));
  const check = async (expected: RelayStatus, path = '/health') => {
    const port = (health.address() as import('node:net').AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    const ok = expected === 'ready' || path === '/live';
    assert.equal(response.status, ok ? 200 : 503);
    assert.deepEqual(await response.json(), { ok, relay: expected });
  };
  await check('initializing');
  let first!: WebSocket, second!: WebSocket;
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 500 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(check());
  };
  wss.on('connection', (ws, req) => {
    assert.equal(new URL(req.url!, 'http://test').searchParams.get('registration'), 'routed');
    if (!first) first = ws; else second = ws;
    ws.on('message', (data) => {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'daemon_update_probe') probes.push(frame);
      if (frame.type === 'computer_hello') advertisedModes.push(frame.runtime?.managedUpdates);
    });
  });
  const client = startRoomClient({
    computerId: 'readiness-fixture', config: baseConfig(port), harness: fakeHarness,
    vault: fakeVault, turnLogs: tmpTurnStore(), logger: () => {},
    updateReadiness: { managed, version: '0.10.0', status: state => { relay = state; }, changed: (ready) => states.push(ready) },
  });
  try {
    await until(() => probes.length === 1);
    assert.ok(advertisedModes.length > 0);
    assert.equal(advertisedModes[0], managed ? 1 : undefined, 'readiness must not make a development daemon advertise managed updates');
    assert.equal(states.includes(true), false, 'open is not authenticated readiness');
    await check('registering');
    await check('registering', '/live');
    first.send(JSON.stringify({ ...probes[0], type: 'daemon_update_ready' }));
    await until(() => relay === 'compatibility');
    await check('compatibility');
    const ack = { type: 'daemon_update_ready', computerId: 'readiness-fixture' };
    first.send(JSON.stringify({ ...probes[0], ...ack, computerId: 'another-installation' }));
    first.send(JSON.stringify({ ...probes[0], ...ack, version: '0.9.0' }));
    first.send(JSON.stringify({ ...probes[0], ...ack, nonce: randomUUID() }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(states.includes(true), false);
    first.send(JSON.stringify({ ...probes[0], ...ack }));
    await until(() => states.at(-1) === true);
    await check('ready');
    first.close(4401, 'unauthorized');
    await until(() => relay === 'authentication');
    await check('authentication');
    await until(() => probes.length === 2);
    assert.equal(states.at(-1), false);
    assert.notEqual(probes[0]!.nonce, probes[1]!.nonce);
    second.send(JSON.stringify({ ...probes[0], ...ack }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(states.at(-1), false, 'old connection cannot acknowledge the new one');
    second.send(JSON.stringify({ ...probes[1], ...ack }));
    await until(() => states.at(-1) === true);
    assert.ok(advertisedModes.every(value => value === (managed ? 1 : undefined)), 'reconnect and presence refresh preserve the launch mode');
    client.stop();
    assert.equal(states.at(-1), false);
  } finally {
    health.closeAllConnections();
    health.close();
    client.stop(); await client.drain(); wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

for (const lateEvent of ['close', 'error'] as const) test(`a retired socket's late ${lateEvent} cannot replace the healthy relay connection`, { timeout: 10000 }, async t => {
  const { server, wss, port } = await startTestServer();
  const sockets: WebSocket[] = [];
  const originalEmit = WebSocket.prototype.emit;
  t.mock.method(WebSocket.prototype, 'emit', function (this: WebSocket, event: string | symbol, ...args: unknown[]) {
    if (event === 'open' && this.url?.startsWith(`ws://127.0.0.1:${port}/`)) sockets.push(this);
    return originalEmit.call(this, event, ...args);
  });
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 600 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(check());
  };
  const client = startRoomClient({ computerId: 'reconnect-fixture', config: baseConfig(port),
    harness: fakeHarness, vault: fakeVault, turnLogs: tmpTurnStore(), logger: () => {} });
  try {
    await until(() => sockets.length === 1);
    const retired = sockets[0]!;
    retired.emit('error', new Error('Fixture transport interruption'));
    await until(() => sockets.length === 2);
    if (lateEvent === 'close') retired.emit('close', 4409, Buffer.from('replaced by a newer connection'));
    else retired.emit('error', new Error('Fixture late transport error'));
    await new Promise(resolve => setTimeout(resolve, 1800));
    assert.equal(sockets.length, 2, 'a late event must not schedule another connection over the healthy replacement');
    assert.equal(sockets[1]!.readyState, WebSocket.OPEN);
    assert.equal(retired.readyState, WebSocket.CLOSED, 'the failed socket must be retired rather than left connected');
    assert.equal(wss.clients.size, 1, 'only the replacement may remain connected to the relay');
  } finally {
    client.stop(); await client.drain();
    for (const socket of sockets) socket.terminate();
    for (const socket of wss.clients) socket.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('agent lifecycle requests push authoritative worktree state without a phone request', { timeout: 10000 }, async () => {
  const { WorkspaceRegistry } = await import('../coding/workspaceRegistry.js');
  const { server, wss, port } = await startTestServer();
  const store = tmpTurnStore();
  const workerId = rid(1900);
  store.runtime.set('workers', workerId, { workerId, repoId: 'repo', title: 'Fixture', brief: '', workspaceId: workerId,
    conversationId: 'fixture', state: 'ready', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  const root = mkdtempSync(join(tmpdir(), 'lifecycle-room-'));
  mkdirSync(join(root, '.git'));
  const registry = new WorkspaceRegistry(store.runtime, () => [{ id: 'repo', path: root }]);
  let receive!: (value: Record<string, any>) => void;
  const received = new Promise<Record<string, any>>(resolve => { receive = resolve; });
  wss.on('connection', ws => {
    ws.on('message', raw => {
      const frame = JSON.parse(raw.toString());
      if (frame.type === 'computer_hello') registry.requestLifecycle({ action: 'archive', id: rid(1901), repoId: 'repo', workerId });
      if (frame.kind === 'workspace-update') receive(frame);
    });
  });
  const client = startRoomClient({ computerId: 'lifecycle-mac', config: baseConfig(port), harness: fakeHarness,
    vault: fakeVault, turnLogs: store, workspaces: registry, logger: () => {} });
  try {
    const frame = await received;
    assert.equal(frame.computerId, 'lifecycle-mac');
    assert.equal(frame.requestId, undefined);
    assert.deepEqual(frame.snapshot.scope.repoIds, ['repo']);
    assert.equal(frame.snapshot.operations[0].state, 'waiting');
    assert.equal((await registry.command({ action: 'list' })).operations?.[0]?.state, 'waiting');
  } finally {
    client.stop(); await client.drain(); wss.close();
    rmSync(root, { recursive: true, force: true });
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
