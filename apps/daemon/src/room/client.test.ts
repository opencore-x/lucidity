import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutorStreamEvent, LucidHarness } from '@lucidity/runtime';
import WebSocket from 'ws';
import {
  createHeartbeat,
  dispatchRequest,
  needsRedial,
  roomUrl,
  type DispatchDeps,
  type RoomClientOptions,
} from './client.js';
import { computerRuntime } from './computer.js';
import { TurnLogStore } from '../turnLog.js';
import { cancellationStatus, requestTurnStop } from '../coding/turnCancellation.js';
import { createAttentionPublisher } from '../attention.js';
import { AgentControls } from '../agentControls.js';
import { AutomationService } from '../automations/service.js';
import { AutomationStore } from '../automations/store.js';
import { LaneQueue } from '../queue.js';
import { WorkAdmission } from '../updates/admission.js';
import { DurableTurnQueue } from './turnQueue.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { AttachmentStore } from '../attachments/store.js';
import { createHash } from 'node:crypto';

// A shared turn-log store on a throwaway dir. Most tests inject their own `send`, which
// bypasses the WAL entirely, so this stays empty for them; the `pull` tests build their
// own populated store.
const sharedDir = mkdtempSync(join(tmpdir(), 'lucid-turns-client-'));
const sharedStore = new TurnLogStore({ dir: sharedDir });
after(() => rmSync(sharedDir, { recursive: true, force: true }));

function tmpStore() {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-turns-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return new TurnLogStore({ dir });
}

// Valid uuidv7 ids (version nibble 7, variant nibble 8) so HarnessRequestSchema accepts them.
const rid = (n: number) =>
  `0190bd5e-6c3f-7abc-8def-${String(n).padStart(12, '0')}`;

test('profile commands and model context reach the host without inference', async () => {
  const { deps, sent } = harness();
  let action: unknown, context: unknown, session: unknown;
  deps.providerAccounts = async command => {
    action = command;
    return { revision: 0, accounts: [], routing: { defaults: { claude: 'current', codex: 'current' }, rules: [] }, logins: [] };
  };
  await dispatchRequest(JSON.stringify({ id: rid(1801), kind: 'provider-accounts', command: { action: 'list' } }), deps);
  assert.deepEqual(action, { action: 'list' });
  assert.equal((sent.at(-1) as { kind: string }).kind, 'provider-accounts');
  deps.models = async (_provider, scope, resume) => { context = scope; session = resume; return []; };
  await dispatchRequest(JSON.stringify({ id: rid(1802), kind: 'models', provider: 'codex', context: { repoId: 'flowbi/app', mode: 'in-place' }, sessionId: 'saved' }), deps);
  assert.deepEqual(context, { repoId: 'flowbi/app', mode: 'in-place' });
  assert.equal(session, 'saved');
});

test('durable delivery rejects a cleared conversation but replays an already accepted request', async () => {
  const logs = tmpStore();
  const { deps, sent } = harness({}, logs);
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, lanes: new LaneQueue(), sendRaw: frame => sent.push(frame),
    execute: async () => assert.fail('Receipt recovery must not execute a message') });
  queue.stop(); deps.turnQueue = queue;
  let revision = '1';
  deps.workspaces = { editorWorkspace: () => ({ revision }) } as unknown as WorkspaceRegistry;
  const request = { id: rid(1410), kind: 'code', repoId: 'repo', mode: 'in-place', prompt: 'Keep one message',
    queue: true, stream: true, expectedConversationRevision: '0' };
  await dispatchRequest(JSON.stringify(request), deps);
  assert.match((sent.at(-1) as any).message, /conversation changed/);
  assert.equal(logs.runtime.command(request.id), undefined, 'a stale message is never accepted');
  revision = '0'; await dispatchRequest(JSON.stringify(request), deps);
  assert.ok(logs.runtime.command(request.id));
  const before = logs.read(request.id).frames.length;
  revision = '1'; sent.length = 0;
  await dispatchRequest(JSON.stringify(request), deps);
  assert.equal((sent[0] as any).type, 'accepted');
  assert.equal(logs.read(request.id).frames.length, before, 'duplicate recovery only replays its receipt');
});

test('queue reorder sends committed positions live and in history, and refuses a stale retry', async () => {
  const logs = tmpStore();
  const { deps, sent } = harness({}, logs);
  const repo = mkdtempSync(join(tmpdir(), 'lucid-queue-repo-'));
  mkdirSync(join(repo, '.git'));
  after(() => rmSync(repo, { recursive: true, force: true }));
  const config = { repoRoots: [], repos: [{ id: 'repo', path: repo }], capabilities: {} };
  assert.ok(computerRuntime({ config } as unknown as RoomClientOptions).features.includes('queue-reorder'));
  deps.workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: 'repo', path: repo }]);
  deps.turnQueue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, lanes: new LaneQueue(),
    admission: new WorkAdmission(), sendRaw: frame => sent.push(frame),
    execute: async () => assert.fail('Reordering cannot resume work') });
  const [a, b] = [rid(1420), rid(1421)] as const;
  for (const id of [a, b]) await dispatchRequest(JSON.stringify({ id, kind: 'code', repoId: 'repo', mode: 'in-place',
    prompt: id, stream: true, queue: true, afterRequestId: id === b ? a : undefined }), deps);
  const move = { id: rid(1422), kind: 'queue-control', action: 'reorder', targetId: b, beforeId: a, expectedOrder: [a, b] };
  sent.length = 0;
  await dispatchRequest(JSON.stringify(move), deps);
  assert.deepEqual(sent.at(-1), { kind: 'control', requestId: move.id, accepted: true });
  const history = await deps.workspaces.command({ action: 'history', repoId: 'repo', checkout: true });
  assert.deepEqual(history.runs?.map(run => run.requestId), [b, a]);
  assert.deepEqual(history.runs?.map(run => run.frames.at(-1)?.queuePosition), [0, 1]);
  assert.deepEqual(sent.slice(0, -1), history.runs?.map(run => run.frames.at(-1)));
  sent.length = 0;
  await dispatchRequest(JSON.stringify({ ...move, id: rid(1423) }), deps);
  assert.equal(sent.length, 1);
  assert.equal((sent[0] as { accepted: boolean }).accepted, false);
  deps.turnQueue.stop();
});

test('queued draft requests return original attachments without cancelling or running a turn', async () => {
  const { deps, sent } = harness({});
  const logs = tmpStore();
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, lanes: new LaneQueue(), sendRaw() {},
    execute: async () => assert.fail('Reading a draft cannot run a turn') });
  queue.stop();
  deps.turnQueue = queue;
  const images = [{ mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }];
  queue.enqueue({ id: rid(1400), kind: 'code', senderKind: 'human', repoId: 'repo', prompt: 'Keep the screenshot', queue: true, stream: true, images });
  const request = { id: rid(1401), kind: 'queue-control', action: 'draft', targetId: rid(1400) };
  await dispatchRequest(JSON.stringify(request), deps);
  assert.deepEqual(sent[0], { kind: 'control', requestId: request.id, accepted: true, queuedDraft: { text: 'Keep the screenshot', images } });
  assert.equal(logs.read(rid(1400)).terminated, false);
  await dispatchRequest(JSON.stringify({ ...request, id: rid(1402), senderKind: 'agent' }), deps);
  assert.equal((sent.at(-1) as any).accepted, false);
  assert.match((sent.at(-1) as any).message, /human client/);
});

test('uploaded document drafts keep references, reject old clients, and replay acceptance without rereading expired uploads', async () => {
  const logs = tmpStore(), { deps, sent } = harness({}, logs);
  const root = mkdtempSync(join(tmpdir(), 'queued-documents-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  deps.attachments = new AttachmentStore(root, { previews: false });
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, lanes: new LaneQueue(), sendRaw: frame => sent.push(frame),
    execute: async () => assert.fail('Draft recovery cannot run a turn') });
  queue.stop(); deps.turnQueue = queue;
  const bytes = Buffer.from('PowerPoint document');
  const metadata = { fileId: rid(1450), name: 'Models.ppt', mediaType: 'application/vnd.ms-powerpoint', size: bytes.length,
    md5: createHash('md5').update(bytes).digest('hex') };
  await deps.attachments.command({ action: 'start', ...metadata });
  const request = { id: rid(1451), kind: 'code', repoId: 'repo', prompt: 'Read this presentation', queue: true, stream: true, uploadedFiles: [metadata.fileId] };
  await dispatchRequest(JSON.stringify(request), deps);
  assert.equal(logs.runtime.command(request.id), undefined, 'unfinished files are not accepted');
  await deps.attachments.command({ action: 'chunk', fileId: metadata.fileId, offset: 0, base64: bytes.toString('base64') });
  await deps.attachments.command({ action: 'finish', fileId: metadata.fileId });
  await dispatchRequest(JSON.stringify(request), deps);
  assert.deepEqual(logs.runtime.fileNames(logs.runtime.command(request.id)!), ['Models.ppt']);
  const draft = { id: rid(1452), kind: 'queue-control', action: 'draft', targetId: request.id, includeFiles: true };
  await dispatchRequest(JSON.stringify(draft), deps);
  assert.equal((sent.at(-1) as any).accepted, false, 'old clients cannot silently drop documents');
  await dispatchRequest(JSON.stringify({ ...draft, includeUploadedFiles: true }), deps);
  assert.deepEqual((sent.at(-1) as any).queuedDraft.uploadedFiles, [metadata]);
  assert.equal(logs.read(request.id).terminated, false, 'draft lookup leaves the queued original intact');
  rmSync(root, { recursive: true, force: true });
  sent.length = 0;
  await dispatchRequest(JSON.stringify(request), deps);
  assert.equal((sent[0] as any).type, 'accepted', 'an already accepted retry does not depend on temporary upload storage');
  await dispatchRequest(JSON.stringify({ ...draft, includeUploadedFiles: true }), deps);
  assert.equal((sent.at(-1) as any).accepted, false);
  assert.equal(logs.read(request.id).terminated, false, 'an unavailable attachment cannot erase the original');
});

test('editor controls return correlated results and require a human client', async () => {
  const { deps, sent } = harness({}); let calls = 0;
  deps.workspaceIO = async () => { calls++; return { paths: ['file.txt'], truncated: false }; };
  const request = { id: rid(1301), kind: 'workspace-io', command: { repoId: 'repo', checkout: true, operation: { action: 'files' } } };
  await dispatchRequest(JSON.stringify(request), deps);
  assert.deepEqual(sent, [{ requestId: request.id, kind: 'workspace-io', result: { paths: ['file.txt'], truncated: false } }]);
  await dispatchRequest(JSON.stringify({ ...request, id: rid(1302), senderKind: 'agent' }), deps);
  assert.equal(calls, 1);
  assert.match((sent.at(-1) as unknown as { message: string }).message, /human client/);
});

test('a worktree refusal keeps its code so clients can tell it from a failure', async () => {
  const { deps, sent } = harness({});
  deps.workspaceIO = async () => { throw Object.assign(new Error('This worktree is not ready for editing.'), { code: 'worktree_unavailable' }); };
  await dispatchRequest(JSON.stringify({ id: rid(1303), kind: 'workspace-io', command: { repoId: 'repo', workerId: rid(1304), operation: { action: 'shellList' } } }), deps);
  assert.deepEqual(sent.at(-1), { type: 'error', requestId: rid(1303), message: 'This worktree is not ready for editing.', code: 'worktree_unavailable' });
  deps.workspaceIO = async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); };
  await dispatchRequest(JSON.stringify({ id: rid(1305), kind: 'workspace-io', command: { repoId: 'repo', workerId: rid(1304), operation: { action: 'shellList' } } }), deps);
  assert.equal((sent.at(-1) as { code?: string }).code, undefined, 'only known codes are forwarded');
});

test('recall source requests use the private backend without starting inference', async () => {
  const { deps, sent } = harness({ ask: async () => assert.fail('Recall must not start a model') });
  deps.recallService = { binding: () => 'owner', search: () => ({ hits: [], coverage: [] }),
    read: () => ({ status: 'unavailable', message: 'This source was deleted.' }) };
  await dispatchRequest(JSON.stringify({ id: rid(1300), kind: 'recall', command: {
    action: 'read', id: 'original', revision: 'old', owner: 'owner' } }), deps);
  assert.deepEqual(sent, [{ requestId: rid(1300), kind: 'recall', result: { status: 'unavailable', message: 'This source was deleted.' } }]);
});

test('usage replies are read-only and provider failures do not expose raw diagnostics', async () => {
  const { deps, sent } = harness({});
  const usage = { provider: 'codex' as const, status: 'available' as const, sampledAt: new Date().toISOString(), windows: [] };
  deps.usage = async (provider) => { assert.equal(provider, 'codex'); return usage; };
  await dispatchRequest(JSON.stringify({ id: rid(990), kind: 'usage', provider: 'codex' }), deps);
  assert.deepEqual(sent, [{ kind: 'usage', requestId: rid(990), usage }]);
  deps.usage = async () => { throw new Error('private provider credentials'); };
  await dispatchRequest(JSON.stringify({ id: rid(991), kind: 'usage', provider: 'codex' }), deps);
  assert.equal(JSON.stringify(sent).includes('private provider credentials'), false);
  assert.equal((sent.at(-1) as unknown as { type: string }).type, 'error');
});

test('legacy worker starts share ownership with pulls and follow-ups until teardown completes', async () => {
  const store = tmpStore();
  const { deps, sent } = harness({}, store);
  deps.recordAcceptance = true;
  deps.queue = new LaneQueue();
  deps.send = (frame) => {
    const event = frame as Record<string, unknown>;
    sent.push(typeof event.requestId === 'string' ? store.append(event.requestId, event) : event);
  };
  let finish!: () => void;
  let release!: () => void;
  const working = new Promise<void>((resolve) => { finish = resolve; });
  const teardown = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const firstStarted = new Promise<void>((resolve) => { started = resolve; });
  const starts: string[] = [];
  const worker = rid(980);
  deps.codeHandler = async (req, ctx) => {
    starts.push(req.id);
    ctx.send({ type: 'delta', requestId: req.id, text: 'working' });
    if (req.id === worker) { started(); await working; }
    ctx.send({ type: 'done', requestId: req.id, text: 'finished', sessionId: 'session' });
    if (req.id === worker) await teardown;
  };
  const first = dispatchRequest(JSON.stringify({ id: worker, kind: 'code', repoId: 'repo', workerId: worker, prompt: 'review', stream: true }), deps);
  await firstStarted;
  await dispatchRequest(JSON.stringify({ id: rid(982), kind: 'pull', targetId: worker, sinceSeq: 0 }), deps);
  assert.equal(store.read(worker).terminated, false, 'pull cannot end the live worker');
  const next = dispatchRequest(JSON.stringify({ id: rid(983), kind: 'code', repoId: 'repo', workerId: worker, prompt: 'follow up', resume: 'session', stream: true }), deps);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(starts, [worker]);
  assert.equal(store.read(worker).terminated, false, 'provider completion waits for teardown');
  release();
  await Promise.all([first, next]);
  assert.deepEqual(starts, [worker, rid(983)]);
  assert.equal(store.read(worker).frames.filter((f) => ['done', 'error', 'cancelled'].includes(String(f.type))).length, 1);
});

test('cancel waits for the running owner to release before publishing its terminal', async () => {
  const { deps, sent } = harness();
  let release!: () => void;
  const teardown = new Promise<void>((resolve) => { release = resolve; });
  deps.codeHandler = async (_, ctx) => { await teardown; assert.ok(ctx.signal?.aborted); };
  const run = dispatchRequest(JSON.stringify({ id: rid(984), kind: 'code', repoId: 'repo', prompt: 'work', stream: true }), deps);
  await dispatchRequest(JSON.stringify({ id: rid(985), kind: 'cancel', targetId: rid(984) }), deps);
  assert.equal(sent.length, 0);
  assert.ok(deps.inFlight!.has(rid(984)));
  release();
  await run;
  assert.deepEqual(sent, [{ type: 'cancelled', requestId: rid(984) }]);
});

test('owner stop owns its attribution and a completed Code reply survives a stop race', async () => {
  const logs = tmpStore();
  const { deps } = harness({}, logs);
  deps.recordAcceptance = true;
  deps.send = frame => {
    const event = frame as Record<string, unknown>;
    if (typeof event.requestId === 'string') logs.append(event.requestId, event);
  };
  const targetId = rid(2984);
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(done => { entered = done; });
  const working = new Promise<void>(done => { release = done; });
  deps.codeHandler = async (_, ctx) => {
    entered();
    await working;
    ctx.send({ type: 'done', requestId: targetId, text: 'Actual result' });
  };
  const delivery = dispatchRequest(JSON.stringify({ id: targetId, kind: 'code', repoId: 'repo', prompt: 'work', stream: true }), deps);
  await started;
  try {
    await dispatchRequest(JSON.stringify({ id: rid(2985), kind: 'cancel', targetId }), deps);
    assert.equal(requestTurnStop(logs.runtime, targetId, deps.inFlight?.get(targetId),
      { actor: 'orchestrator', reason: 'Late retry' }), true);
    assert.deepEqual(cancellationStatus(logs.runtime, targetId), { phase: 'requested', actor: 'owner' });
  } finally { release(); }
  await delivery;
  assert.equal(logs.runtime.terminal(targetId)?.text, 'Actual result');
  assert.deepEqual(cancellationStatus(logs.runtime, targetId), { phase: 'unconfirmed', actor: 'owner' });
});

test('a late Stop replays completed work without appending another terminal', async () => {
  const store = tmpStore();
  const targetId = rid(987);
  store.append(targetId, { type: 'delta', requestId: targetId, text: 'answer' });
  store.append(targetId, { type: 'done', requestId: targetId, text: 'answer', sessionId: 'session' });
  const before = store.read(targetId).frames;
  const { deps, sent } = harness({}, store);
  deps.codeHandler = async () => assert.fail('Stop must not start new inference');
  await dispatchRequest(JSON.stringify({ id: rid(988), kind: 'cancel', targetId }), deps);
  assert.deepEqual(sent, before);
  assert.deepEqual(store.read(targetId).frames, before);
});

test('failed durable admission never starts provider work', async () => {
  const store = tmpStore();
  store.close();
  const { deps, sent } = harness({}, store);
  deps.recordAcceptance = true;
  let starts = 0;
  deps.codeHandler = async () => { starts++; };
  await dispatchRequest(JSON.stringify({ id: rid(986), kind: 'code', repoId: 'repo', prompt: 'work', stream: true }), deps);
  assert.equal(starts, 0);
  assert.match((sent[0] as { message: string }).message, /Cannot accept this request safely/);
});

async function* streamOf(
  events: ExecutorStreamEvent[],
): AsyncIterable<ExecutorStreamEvent> {
  for (const ev of events) yield ev;
}

function fakeHarness(overrides: Partial<LucidHarness> = {}): LucidHarness {
  return {
    ask: async () => ({ text: 'ask-answer', sessionId: 's1', costUsd: 0.01 }),
    askStream: () =>
      streamOf([
        { type: 'delta', text: 'he' },
        { type: 'delta', text: 'llo' },
        { type: 'done', text: 'hello', sessionId: 's2', costUsd: 0.02 },
      ]),
    briefing: async () => ({ text: 'briefing-answer', costUsd: 0.03 }),
    attentionBoard: async () => ({
      boards: [{ text: 'board-answer' }],
      costUsd: 0.01,
    }),
    briefingStream: () =>
      streamOf([{ type: 'done', text: 'brief', costUsd: 0.04 }]),
    journal: async () => ({
      entries: [
        {
          id: 'f1',
          kind: 'briefing',
          title: 'Briefing',
          body: 'b',
          createdAt: '2026-07-02T08:00:00.000Z',
        },
      ],
      nextBefore: '2026-07-02T08:00:00.000Z',
    }),
    ...overrides,
  };
}

function harness(
  overrides: Partial<LucidHarness> = {},
  turnLogs: TurnLogStore = sharedStore,
): {
  deps: DispatchDeps;
  sent: unknown[];
} {
  const sent: unknown[] = [];
  const deps: DispatchDeps = {
    harness: fakeHarness(overrides),
    askContext: async () => ({
      user: { name: 'Ankit' },
      model: 'haiku',
      effort: 'low',
    }),
    briefingContext: async () => ({
      user: { name: 'Ankit', email: 'a@b.c' },
      tasks: [],
      flagged: [],
    }),
    send: (obj) => sent.push(obj),
    sendRaw: (obj) => sent.push(obj),
    turnLogs,
    inFlight: new Map(),
  };
  return { deps, sent };
}

test('ask (buffered) → AskResponse correlated by request id', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(
    JSON.stringify({ id: rid(1), kind: 'ask', prompt: 'hi' }),
    deps,
  );
  assert.deepEqual(sent, [
    {
      requestId: rid(1),
      kind: 'ask',
      text: 'ask-answer',
      sessionId: 's1',
      costUsd: 0.01,
    },
  ]);
});

test('recording requests return a transcript without invoking the agent, with cancellation and validation', async () => {
  const { deps, sent } = harness({
    ask: async () => {
      throw new Error('must not execute an action');
    },
  });
  const transcript = {
    text: 'Add a task.',
    modelId: 'test-model',
    durationSeconds: 2,
  };
  const audio = { format: 'wav', base64: 'YWJj' };
  deps.speech = {
    transcribe: async (received) => {
      assert.deepEqual(received, audio);
      return transcript;
    },
  };
  await dispatchRequest(
    JSON.stringify({ id: rid(960), kind: 'transcribe', audio }),
    deps,
  );
  assert.deepEqual(sent, [
    { requestId: rid(960), kind: 'transcription', transcript },
  ]);
  sent.length = 0;
  await dispatchRequest(
    JSON.stringify({
      id: rid(961),
      kind: 'transcribe',
      audio: { path: '/tmp/private' },
    }),
    deps,
  );
  assert.equal((sent[0] as unknown as { type: string }).type, 'error');
  sent.length = 0;
  deps.speech = {
    transcribe: async (_, signal) =>
      new Promise((_, reject) =>
        signal!.addEventListener(
          'abort',
          () => reject(new DOMException('cancelled', 'AbortError')),
          { once: true },
        ),
      ),
  };
  const pending = dispatchRequest(
    JSON.stringify({ id: rid(962), kind: 'transcribe', audio }),
    deps,
  );
  await dispatchRequest(
    JSON.stringify({ id: rid(963), kind: 'cancel', targetId: rid(962) }),
    deps,
  );
  await pending;
  assert.equal(
    sent.some(
      (message) => (message as { kind?: string }).kind === 'transcription',
    ),
    false,
  );
  assert.equal(deps.inFlight!.has(rid(962)), false);
});

test('phone automation reads and actions use the same durable service as the local gateway', async (t) => {
  const { deps, sent } = harness();
  const dir = mkdtempSync(join(tmpdir(), 'lucid-room-automations-'));
  const service = new AutomationService({
    store: new AutomationStore(dir),
    validateRepo: () => {},
    saveGuidance: async () => {},
    connections: () => ({ figma: false, pinterest: false }),
    scheduledWork: () => true,
    execute: async () => ({ summary: 'Finished' }),
  });
  t.after(async () => {
    await service.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  deps.automations = service;
  await dispatchRequest(
    JSON.stringify({ id: rid(950), kind: 'getAutomations' }),
    deps,
  );
  assert.equal((sent.at(-1) as { kind: string }).kind, 'automations');
  await dispatchRequest(
    JSON.stringify({
      id: rid(951),
      kind: 'automation',
      command: {
        action: 'save',
        input: {
          repoId: 'repo',
          pinterestUrl: 'https://www.pinterest.com/you/board/',
          figmaUrl: 'https://www.figma.com/design/abc/Deck',
          brief: 'Design cards',
          schedule: { timezone: 'Asia/Kolkata' },
        },
      },
    }),
    deps,
  );
  assert.equal(service.snapshot().jobs.length, 1);
  assert.equal((sent.at(-1) as { requestId: string }).requestId, rid(951));
});

test('ask (stream) → delta events then a done event', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(
    JSON.stringify({ id: rid(2), kind: 'ask', prompt: 'hi', stream: true }),
    deps,
  );
  assert.deepEqual(sent, [
    { type: 'delta', requestId: rid(2), text: 'he' },
    { type: 'delta', requestId: rid(2), text: 'llo' },
    {
      type: 'done',
      requestId: rid(2),
      text: 'hello',
      sessionId: 's2',
      costUsd: 0.02,
    },
  ]);
});

test('ask (stream) forwards the provider retrying as a status frame, ahead of the answer', async () => {
  const { deps, sent } = harness({ askStream: () => streamOf([
    { type: 'retry', attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' },
    { type: 'done', text: 'ok' },
  ]) });
  await dispatchRequest(JSON.stringify({ id: rid(3), kind: 'ask', prompt: 'hi', stream: true }), deps);
  assert.deepEqual(sent.map((frame) => (frame as { type: string }).type), ['retry', 'done']);
  assert.deepEqual(sent[0], { type: 'retry', requestId: rid(3), attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' });
});

test('phone questions reach journal retrieval and carry its evidence into chat', async () => {
  const prompt = 'When did I visit Jaquar?';
  const journal = '2026-07-31:\n  Today I went to Jaquar.';
  let asked = false;
  const { deps } = harness({
    ask: async (input) => {
      asked = true;
      assert.equal(input.prompt, prompt);
      assert.equal(input.journal, journal);
      return { text: '31 July' };
    },
  });
  deps.askContext = async (query) => {
    assert.equal(query, prompt);
    return {
      user: { name: 'Ankit' },
      model: 'default',
      effort: 'auto',
      journal,
    };
  };
  await dispatchRequest(
    JSON.stringify({ id: rid(70), kind: 'ask', prompt }),
    deps,
  );
  assert.ok(asked);
});

test('briefing (buffered) → BriefingResponse', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(JSON.stringify({ id: rid(3), kind: 'briefing' }), deps);
  assert.deepEqual(sent, [
    {
      requestId: rid(3),
      kind: 'briefing',
      text: 'briefing-answer',
      costUsd: 0.03,
    },
  ]);
});

test('journal → JournalResponse with entries + cursor', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(
    JSON.stringify({ id: rid(4), kind: 'journal', limit: 10 }),
    deps,
  );
  assert.deepEqual(sent, [
    {
      requestId: rid(4),
      kind: 'journal',
      entries: [
        {
          id: 'f1',
          kind: 'briefing',
          title: 'Briefing',
          body: 'b',
          createdAt: '2026-07-02T08:00:00.000Z',
        },
      ],
      nextBefore: '2026-07-02T08:00:00.000Z',
    },
  ]);
});

test('a harness failure becomes a correlated error event', async () => {
  const { deps, sent } = harness({
    ask: async () => {
      throw new Error('engine down');
    },
  });
  await dispatchRequest(
    JSON.stringify({ id: rid(5), kind: 'ask', prompt: 'hi' }),
    deps,
  );
  assert.deepEqual(sent, [
    { type: 'error', requestId: rid(5), message: 'engine down' },
  ]);
});

test('invalid JSON and schema-invalid requests are dropped (no reply)', async () => {
  const { deps, sent } = harness();
  await dispatchRequest('not json', deps);
  await dispatchRequest(
    JSON.stringify({ id: 'not-a-uuid', kind: 'ask', prompt: 'hi' }),
    deps,
  );
  await dispatchRequest(JSON.stringify({ id: rid(6), kind: 'unknown' }), deps);
  assert.equal(sent.length, 0);
});

test("cancel aborts the in-flight request's signal and replies cancelled", async () => {
  const { deps, sent } = harness({
    askStream: (input) => {
      assert.equal(input.signal?.aborted, false);
      return (async function* () {
        input.signal?.addEventListener('abort', () => {}, { once: true });
        yield { type: 'delta', text: 'wo' } as ExecutorStreamEvent;
        // Simulate the phone cancelling mid-stream.
        await dispatchRequest(
          JSON.stringify({ id: rid(8), kind: 'cancel', targetId: rid(7) }),
          deps,
        );
        assert.equal(input.signal?.aborted, true);
      })();
    },
  });
  await dispatchRequest(
    JSON.stringify({ id: rid(7), kind: 'ask', prompt: 'hi', stream: true }),
    deps,
  );
  assert.deepEqual(sent, [
    { type: 'delta', requestId: rid(7), text: 'wo' },
    { type: 'cancelled', requestId: rid(7) },
  ]);
});

test('cancel with an unknown targetId is a no-op', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(
    JSON.stringify({ id: rid(9), kind: 'cancel', targetId: rid(10) }),
    deps,
  );
  assert.equal(sent.length, 0);
});

test('pull replays a completed turn from seq 0', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const store = tmpStore();
  const target = rid(30);
  store.append(target, { type: 'delta', requestId: target, text: 'he' });
  store.append(target, { type: 'delta', requestId: target, text: 'llo' });
  store.append(target, {
    type: 'done',
    requestId: target,
    text: 'hello',
    sessionId: 's',
  });
  const { deps, sent } = harness({}, store);
  now = 2_000; // Replaying must retain the original daemon timestamp.
  await dispatchRequest(
    JSON.stringify({
      id: rid(31),
      kind: 'pull',
      targetId: target,
      sinceSeq: 0,
    }),
    deps,
  );
  assert.deepEqual(sent, [
    { type: 'delta', requestId: target, text: 'he', seq: 1, at: 1_000 },
    { type: 'delta', requestId: target, text: 'llo', seq: 2, at: 1_000 },
    { type: 'done', requestId: target, text: 'hello', sessionId: 's', seq: 3, at: 1_000 },
  ]);
});

test('pull replays only frames after sinceSeq', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const store = tmpStore();
  const target = rid(32);
  store.append(target, { type: 'delta', requestId: target, text: 'he' });
  store.append(target, { type: 'delta', requestId: target, text: 'llo' });
  store.append(target, { type: 'done', requestId: target, text: 'hello' });
  const { deps, sent } = harness({}, store);
  now = 2_000; // Replaying must retain the original daemon timestamp.
  await dispatchRequest(
    JSON.stringify({
      id: rid(33),
      kind: 'pull',
      targetId: target,
      sinceSeq: 2,
    }),
    deps,
  );
  assert.deepEqual(sent, [
    { type: 'done', requestId: target, text: 'hello', seq: 3, at: 1_000 },
  ]);
});

test('pull for a turn with no log → a "no longer available" error', async () => {
  const store = tmpStore();
  const target = rid(40);
  const { deps, sent } = harness({}, store);
  await dispatchRequest(
    JSON.stringify({
      id: rid(41),
      kind: 'pull',
      targetId: target,
      sinceSeq: 0,
    }),
    deps,
  );
  assert.deepEqual(sent, [
    {
      type: 'error',
      requestId: target,
      message: 'This turn is no longer available to resume.',
    },
  ]);
});

test('pull only observes an open log; startup recovery owns uncertain outcomes', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const store = tmpStore();
  const target = rid(42);
  store.append(target, { type: 'delta', requestId: target, text: 'partial' });
  const { deps, sent } = harness({}, store);
  now = 2_000; // Replaying must retain the original daemon timestamp.
  await dispatchRequest(JSON.stringify({ id: rid(43), kind: 'pull', targetId: target, sinceSeq: 0 }), deps);
  assert.deepEqual(sent, [{ type: 'delta', requestId: target, text: 'partial', seq: 1, at: 1_000 }]);
  assert.equal(store.read(target).terminated, false);
  store.reconcile(() => false);
  assert.equal(store.read(target).terminated, true);
  assert.equal(store.read(target).frames.at(-1)?.code, 'interrupted_unknown');
});

test('pull for an open turn that is still in-flight replays without a terminal', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const store = tmpStore();
  const target = rid(44);
  store.append(target, { type: 'delta', requestId: target, text: 'partial' });
  const { deps, sent } = harness({}, store);
  deps.inFlight?.set(target, new AbortController()); // the run is alive
  now = 2_000; // Replaying must retain the original daemon timestamp.
  await dispatchRequest(
    JSON.stringify({
      id: rid(45),
      kind: 'pull',
      targetId: target,
      sinceSeq: 0,
    }),
    deps,
  );
  assert.deepEqual(sent, [
    { type: 'delta', requestId: target, text: 'partial', seq: 1, at: 1_000 },
  ]);
  assert.equal(
    store.read(target).terminated,
    false,
    'a live turn is left open for its own frames to continue',
  );
});

test('pull beyond the last frame republishes only live approvals without rerunning work', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const store = tmpStore();
  const target = rid(144);
  const { deps, sent } = harness({}, store);
  const controls = new AgentControls([]);
  deps.controls = controls;
  const abort = new AbortController();
  deps.inFlight?.set(target, abort);
  const pending = controls.request(
    target,
    { id: 'native', toolName: 'Shell', toolInput: {} },
    abort.signal,
    (frame) =>
      sent.push(store.append(target, frame as Record<string, unknown>)),
  );
  try {
    const first = store.read(target).frames[0];
    assert.ok(first);
    sent.length = 0;
    const pull = () =>
      dispatchRequest(
        JSON.stringify({
          id: rid(145),
          kind: 'pull',
          targetId: target,
          sinceSeq: store.read(target).maxSeq,
        }),
        deps,
      );
    now = 2_000;
    await pull();
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [
      { ...first, at: 2_000, seq: first.seq + 1 },
    ]);
    controls.approve(target, first.id as string, true);
    assert.equal(await pending, true);
    sent.length = 0;
    await pull();
    assert.deepEqual(sent, [], 'a resolved approval must never reappear');
  } finally {
    abort.abort();
  }
});

test('ask (stream) with a dead --resume that HANGS → first-output deadline retries fresh', async () => {
  const { deps, sent } = harness({
    askStream: (input) => {
      if (input.resume) {
        // A dead resume handle: emits nothing and never completes on its own — it
        // ends only when the deadline aborts our signal. The old empty-stream
        // self-heal would hang here forever.
        return (async function* () {
          await new Promise<void>((resolve) => {
            if (input.signal?.aborted) return resolve();
            input.signal?.addEventListener('abort', () => resolve(), {
              once: true,
            });
          });
        })();
      }
      return streamOf([
        { type: 'delta', text: 'fresh' },
        { type: 'done', text: 'fresh', sessionId: 's-new', costUsd: 0.01 },
      ]);
    },
  });
  deps.resumeDeadlineMs = 20;
  await dispatchRequest(
    JSON.stringify({
      id: rid(11),
      kind: 'ask',
      prompt: 'hi',
      stream: true,
      resume: 'dead',
    }),
    deps,
  );
  assert.deepEqual(sent, [
    { type: 'delta', requestId: rid(11), text: 'fresh' },
    // The dropped resume → fresh session is flagged so the phone can surface the memory reset.
    {
      type: 'done',
      requestId: rid(11),
      text: 'fresh',
      sessionId: 's-new',
      costUsd: 0.01,
      freshStart: true,
    },
  ]);
});

test('ask (stream) with a live --resume streams it and does NOT retry fresh', async () => {
  const calls: (string | undefined)[] = [];
  const { deps, sent } = harness({
    askStream: (input) => {
      calls.push(input.resume);
      return streamOf([
        { type: 'delta', text: 'r' },
        { type: 'done', text: 'r', sessionId: 's', costUsd: 0 },
      ]);
    },
  });
  deps.resumeDeadlineMs = 50;
  await dispatchRequest(
    JSON.stringify({
      id: rid(12),
      kind: 'ask',
      prompt: 'hi',
      stream: true,
      resume: 'good',
    }),
    deps,
  );
  assert.deepEqual(calls, ['good']); // only the resumed attempt ran — no fresh retry
  assert.deepEqual(sent, [
    { type: 'delta', requestId: rid(12), text: 'r' },
    { type: 'done', requestId: rid(12), text: 'r', sessionId: 's', costUsd: 0 },
  ]);
});

test("repos → each row carries its live branch and the daemon's in-place stance (#121)", async () => {
  const { deps, sent } = harness();
  deps.listRepos = async () => [
    { id: 'opencore/lucidity', branch: 'main', allowInPlace: true },
    { id: 'opencore/detached', allowInPlace: true }, // detached HEAD → no branch
  ];
  await dispatchRequest(JSON.stringify({ id: rid(9), kind: 'repos' }), deps);
  assert.deepEqual(sent, [
    {
      requestId: rid(9),
      kind: 'repos',
      repos: [
        { id: 'opencore/lucidity', branch: 'main', allowInPlace: true },
        { id: 'opencore/detached', allowInPlace: true },
      ],
    },
  ]);
});

test('repos → an empty list when the daemon exposes no repos', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(JSON.stringify({ id: rid(10), kind: 'repos' }), deps);
  assert.deepEqual(sent, [{ requestId: rid(10), kind: 'repos', repos: [] }]);
});

test("code → the phone's workspace mode and expected branch reach the handler verbatim", async () => {
  const { deps, sent } = harness();
  const seen: unknown[] = [];
  deps.codeHandler = async (req) => void seen.push(req);
  const body = {
    id: rid(11),
    kind: 'code',
    repoId: 'r',
    prompt: 'p',
    mode: 'in-place',
    fastMode: { provider: 'codex', model: 'fixture' },
    expectedBranch: 'feature/wip',
  };
  await dispatchRequest(JSON.stringify(body), deps);
  assert.deepEqual(seen, [
    {
      id: rid(11),
      repoId: 'r',
      prompt: 'p',
      images: undefined,
      resume: undefined,
      provider: undefined,
      handoff: undefined,
      workerId: undefined,
      mode: 'in-place',
      fastMode: body.fastMode,
      expectedBranch: 'feature/wip',
    },
  ]);

  // Both stay absent when unsent — runCodeTurn, not the wire, owns the worktree default,
  // and an absent expectedBranch means "don't check".
  await dispatchRequest(
    JSON.stringify({ id: rid(12), kind: 'code', repoId: 'r', prompt: 'p' }),
    deps,
  );
  assert.equal((seen[1] as { mode?: string }).mode, undefined);
  assert.ok(!('fastMode' in (seen[1] as object)));
  assert.equal(
    (seen[1] as { expectedBranch?: string }).expectedBranch,
    undefined,
  );
  assert.equal(sent.length, 0, 'the handler replies, not the dispatcher');
});

test('code → a handoff to the other provider reaches the handler with its conversation', async () => {
  const { deps } = harness();
  const seen: { provider?: string; handoff?: { from: string; transcript: string } }[] = [];
  deps.codeHandler = async (req) => void seen.push(req);
  const handoff = { from: 'codex', transcript: 'User:\nfix the login' };
  await dispatchRequest(
    JSON.stringify({ id: rid(14), kind: 'code', repoId: 'r', prompt: 'carry on', provider: 'claude', handoff }),
    deps,
  );
  assert.equal(seen[0]?.provider, 'claude');
  assert.deepEqual(seen[0]?.handoff, handoff);
});

test('prepared photos are retained before acceptance and passed as vision inputs without re-upload on retry', async () => {
  const { deps } = harness();
  const images = [{ name: 'Screenshot.png', mediaType: 'image/png' as const, dataBase64: 'AAAA' }];
  let reads = 0, runs = 0;
  deps.attachments = { images: async () => { reads++; if (reads > 1) throw new Error('Temporary upload expired'); return images; },
    references: async (ids: string[]) => ids.map(id => ({ id, name: 'Screenshot.png', mediaType: 'image/png', size: 3, sha256: 'a'.repeat(64), origin: 'upload' })),
    bind: async () => {} } as any;
  deps.recordAcceptance = true;
  deps.codeHandler = async request => { runs++; assert.deepEqual(request.images, images); };
  const request = { id: rid(78), kind: 'code', repoId: 'r', prompt: 'Inspect this image', uploadedImages: [rid(79)] };
  await dispatchRequest(JSON.stringify(request), deps);
  await dispatchRequest(JSON.stringify(request), deps);
  assert.equal(reads, 1);
  assert.equal(runs, 1);
  assert.deepEqual(deps.turnLogs.runtime.images(deps.turnLogs.runtime.command(request.id)!), images);
});

test('code → attached photos and documents reach the handler separately', async () => {
  const { deps } = harness();
  const seen: { images?: unknown[]; files?: unknown[]; uploadedFiles?: string[] }[] = [];
  deps.codeHandler = async (req) => void seen.push(req);
  const images = [{ mediaType: 'image/png', dataBase64: 'AAAA' }];
  const files = [{ name: 'report.pdf', mediaType: 'application/pdf', dataBase64: 'cGRm' }];
  await dispatchRequest(
    JSON.stringify({
      id: rid(13),
      kind: 'code',
      repoId: 'r',
      prompt: 'fix this',
      images,
      files,
      uploadedFiles: [rid(777)],
    }),
    deps,
  );
  assert.deepEqual(seen[0]?.images, images);
  assert.deepEqual(seen[0]?.files, files);
  assert.deepEqual(seen[0]?.uploadedFiles, [rid(777)]);
});

// A redacted config view the daemon's getConfig/setConfig deps would return.
function sampleView(over: Record<string, unknown> = {}) {
  return {
    chatModel: 'haiku',
    chatEffort: 'low',
    codeModel: 'opus',
    codeEffort: 'high',
    reflect: true,
    allowInPlace: true,
    briefingTime: '08:00',
    weeklyReview: true,
    weeklyReviewDay: 0,
    weeklyReviewTime: '18:00',
    delivery: 'macos',
    machineName: 'Mac Mini',
    timezone: null,
    capabilities: { tasks: false, memory: false, connected: false },
    apiUrl: 'https://api.lucidity.my',
    chatPort: 4849,
    vaultPath: '/Users/me/.lucidity/vault',
    notesPath: null,
    workspaceRoot: null,
    repos: [],
    repoRoots: [],
    hasOauthToken: false,
    ...over,
  };
}

test('getConfig → replies with the redacted config view', async () => {
  const { deps, sent } = harness();
  deps.getConfig = () => sampleView() as never;
  await dispatchRequest(
    JSON.stringify({ id: rid(20), kind: 'getConfig' }),
    deps,
  );
  assert.deepEqual(sent, [
    { requestId: rid(20), kind: 'config', config: sampleView() },
  ]);
});

test('getConfig → error when the daemon exposes no config handler', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(
    JSON.stringify({ id: rid(21), kind: 'getConfig' }),
    deps,
  );
  assert.equal((sent[0] as { type?: string }).type, 'error');
});

test('setConfig (live-only patch) → acks with new config, no restart, does not relaunch', async () => {
  const { deps, sent } = harness();
  const seen: unknown[] = [];
  let restarted = 0;
  deps.setConfig = (patch, restart) => {
    seen.push({ patch, restart });
    return {
      config: sampleView({ chatEffort: 'max' }) as never,
      needsRestart: false,
      restarting: false,
    };
  };
  deps.requestRestart = () => void restarted++;
  await dispatchRequest(
    JSON.stringify({
      id: rid(22),
      kind: 'setConfig',
      patch: { chatEffort: 'max' },
      restart: false,
    }),
    deps,
  );
  assert.deepEqual(seen, [{ patch: { chatEffort: 'max' }, restart: false }]);
  assert.deepEqual(sent, [
    {
      requestId: rid(22),
      kind: 'config',
      config: sampleView({ chatEffort: 'max' }),
      needsRestart: false,
      restarting: false,
    },
  ]);
  assert.equal(restarted, 0, 'a live-only change never restarts');
});

test('setConfig (boot-wired field, restart requested) → acks restarting AND relaunches after send', async () => {
  const { deps, sent } = harness();
  const order: string[] = [];
  deps.setConfig = () => ({
    config: sampleView({ briefingTime: '09:00' }) as never,
    needsRestart: true,
    restarting: true,
  });
  deps.requestRestart = () => order.push('restart');
  deps.send = (obj) => {
    order.push('send');
    sent.push(obj);
  };
  await dispatchRequest(
    JSON.stringify({
      id: rid(23),
      kind: 'setConfig',
      patch: { briefingTime: '09:00' },
      restart: true,
    }),
    deps,
  );
  assert.equal((sent[0] as { restarting?: boolean }).restarting, true);
  assert.deepEqual(
    order,
    ['send', 'restart'],
    'ack flushes before the restart is triggered',
  );
});

test('setConfig → error when the daemon exposes no setConfig handler', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(
    JSON.stringify({
      id: rid(24),
      kind: 'setConfig',
      patch: { chatEffort: 'low' },
    }),
    deps,
  );
  assert.equal((sent[0] as { type?: string }).type, 'error');
});

function fakeSocket() {
  const calls = { ping: 0, terminate: 0 };
  return {
    calls,
    socket: {
      ping: () => void calls.ping++,
      terminate: () => void calls.terminate++,
    },
  };
}

test('heartbeat pings each tick and never terminates while pongs arrive (#146)', () => {
  const { calls, socket } = fakeSocket();
  const hb = createHeartbeat(socket, 2);
  for (let i = 0; i < 5; i++) {
    hb.tick(); // interval fires
    hb.markAlive(); // pong (or any inbound frame) answers it
  }
  assert.equal(calls.ping, 5);
  assert.equal(calls.terminate, 0);
});

test('heartbeat terminates a half-open socket after deadAfterMisses unanswered pings (#146)', () => {
  const { calls, socket } = fakeSocket();
  const hb = createHeartbeat(socket, 2);
  hb.tick(); // ping #1, missed=1
  hb.tick(); // ping #2, missed=2
  hb.tick(); // missed>=2 → terminate, no further ping
  assert.equal(calls.ping, 2);
  assert.equal(calls.terminate, 1);
});

test('heartbeat markAlive resets the miss counter so a late pong rescues the socket (#146)', () => {
  const { calls, socket } = fakeSocket();
  const hb = createHeartbeat(socket, 2);
  hb.tick(); // ping #1, missed=1
  hb.markAlive(); // pong lands just in time → missed=0
  hb.tick(); // ping #2, missed=1
  hb.tick(); // ping #3, missed=2
  assert.equal(calls.ping, 3);
  assert.equal(calls.terminate, 0);
});

test('roomUrl upgrades http→ws and https→wss and sets role=daemon', () => {
  assert.equal(
    roomUrl('http://localhost:3001'),
    'ws://localhost:3001/api/room?role=daemon',
  );
  assert.equal(
    roomUrl('https://api.lucidity.my'),
    'wss://api.lucidity.my/api/room?role=daemon',
  );
});

// ---- Attention board pull (#320) -------------------------------------------
// The Dashboard fetches on every open, so the cache-vs-recompose decision is what keeps
// opening the app from costing a model turn each time.

test('attention → composes a board when nothing is cached', async () => {
  const { deps, sent } = harness();
  let composed = 0;
  const attention = createAttentionPublisher(() => {});
  deps.attention = attention;
  deps.harness = fakeHarness({
    attentionBoard: async () => {
      composed++;
      return {
        boards: [
          { label: 'SHIPPING', text: 'Two overdue. Start with the deploy.' },
        ],
      };
    },
  });

  await dispatchRequest(
    JSON.stringify({ id: rid(90), kind: 'attention' }),
    deps,
  );

  assert.equal(composed, 1);
  const resp = sent.at(-1) as {
    kind: string;
    board: { boards: { text: string }[] } | null;
  };
  assert.equal(resp.kind, 'attention');
  assert.deepEqual(resp.board?.boards, [
    { label: 'SHIPPING', text: 'Two overdue. Start with the deploy.' },
  ]);
  // Publishing caches them, which is what the next fetch reads.
  assert.equal(
    attention.latest()?.boards[0]?.text,
    'Two overdue. Start with the deploy.',
  );
});

test('attention → serves a fresh cached board without spending a turn', async () => {
  const { deps, sent } = harness();
  let composed = 0;
  const attention = createAttentionPublisher(() => {});
  attention.publish([{ text: 'Cached board.' }], new Date());
  deps.attention = attention;
  deps.harness = fakeHarness({
    attentionBoard: async () => {
      composed++;
      return { boards: [{ text: 'freshly written' }] };
    },
  });

  await dispatchRequest(
    JSON.stringify({ id: rid(91), kind: 'attention' }),
    deps,
  );

  assert.equal(composed, 0, 'a recent board should not be recomposed');
  const resp = sent.at(-1) as { board: { boards: { text: string }[] } | null };
  assert.equal(resp.board?.boards[0]?.text, 'Cached board.');
});

test('attention with refresh → recomposes even when the cache is fresh', async () => {
  const { deps, sent } = harness();
  let composed = 0;
  const attention = createAttentionPublisher(() => {});
  attention.publish([{ text: 'Cached board.' }], new Date());
  deps.attention = attention;
  deps.harness = fakeHarness({
    attentionBoard: async () => {
      composed++;
      return { boards: [{ text: 'freshly written' }] };
    },
  });

  await dispatchRequest(
    JSON.stringify({ id: rid(92), kind: 'attention', refresh: true }),
    deps,
  );

  assert.equal(composed, 1);
  const resp = sent.at(-1) as { board: { boards: { text: string }[] } | null };
  assert.equal(resp.board?.boards[0]?.text, 'freshly written');
});

test('attention → a failed compose keeps the cached board rather than nulling it', async () => {
  const { deps, sent } = harness();
  const attention = createAttentionPublisher(() => {});
  attention.publish(
    [{ text: 'Cached board.' }],
    new Date(Date.now() - 60 * 60 * 1000),
  ); // stale enough to recompose
  deps.attention = attention;
  deps.harness = fakeHarness({
    attentionBoard: async () => {
      throw new Error('claude is not available');
    },
  });

  await dispatchRequest(
    JSON.stringify({ id: rid(93), kind: 'attention' }),
    deps,
  );

  const resp = sent.at(-1) as { board: { boards: { text: string }[] } | null };
  assert.equal(resp.board?.boards[0]?.text, 'Cached board.');
});

// The daemon once sat out of the room for 11 minutes after a Wi-Fi switch: a bare socket error,
// no 'close' behind it, and reconnection hung off 'close' alone. These pin the rule that decides
// whether to dial again, so a dead-but-healthy daemon can't come back.
test('needsRedial → dials when there is no socket at all', () => {
  assert.equal(
    needsRedial({
      stopped: false,
      readyState: undefined,
      reconnectPending: false,
    }),
    true,
  );
});

test('needsRedial → dials when the socket is closed or closing', () => {
  for (const readyState of [WebSocket.CLOSING, WebSocket.CLOSED]) {
    assert.equal(
      needsRedial({ stopped: false, readyState, reconnectPending: false }),
      true,
    );
  }
});

test('needsRedial → leaves a live or dialing socket alone', () => {
  for (const readyState of [WebSocket.OPEN, WebSocket.CONNECTING]) {
    assert.equal(
      needsRedial({ stopped: false, readyState, reconnectPending: false }),
      false,
    );
  }
});

test('needsRedial → never double-dials or fights a stopped client', () => {
  assert.equal(
    needsRedial({
      stopped: false,
      readyState: undefined,
      reconnectPending: true,
    }),
    false,
  );
  assert.equal(
    needsRedial({
      stopped: true,
      readyState: undefined,
      reconnectPending: false,
    }),
    false,
  );
});

test('cancel reaches a provider-owned worker without queuing behind another turn', async () => {
  const { AgentControls } = await import('../agentControls.js');
  const { deps } = harness();
  const cancelled: string[] = [];
  deps.controls = new AgentControls([
    {
      name: 'worker-provider',
      run: async () => ({ text: '' }),
      interrupt: async (id) => {
        cancelled.push(id);
        return true;
      },
    },
  ]);
  await dispatchRequest(
    JSON.stringify({ id: rid(900), kind: 'cancel', targetId: rid(901) }),
    deps,
  );
  assert.deepEqual(cancelled, [rid(901)]);
});

test('an accepted coding request is never executed twice across a reconnect', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-accepted-'));
  try {
    const logs = new TurnLogStore({ dir });
    const { deps } = harness({}, logs);
    let runs = 0;
    deps.recordAcceptance = true;
    deps.codeHandler = async () => {
      runs++;
    };
    const request = JSON.stringify({
      id: rid(999),
      kind: 'code',
      repoId: 'repo',
      prompt: 'edit fixture',
    });
    await dispatchRequest(request, deps);
    await dispatchRequest(request, {
      ...deps,
      turnLogs: new TurnLogStore({ dir }),
      inFlight: new Map(),
    });
    assert.equal(runs, 1);
    assert.equal(logs.read(rid(999)).frames[0]?.type, 'accepted');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the daemon admits a request for fallback when its selected provider is signed out', async () => {
  const { deps } = harness();
  let runs = 0;
  deps.codeHandler = async () => { runs++; };
  deps.runtime = () => ({ protocol: 1, features: ['code', 'provider-fallback'], permissions: ['coding'],
    defaults: { chat: 'claude', code: 'claude' }, providers: {
      claude: { auth: 'login_required', allowance: 'unknown', problem: 'login' },
      codex: { auth: 'authenticated', allowance: 'available' },
    } });
  await dispatchRequest(JSON.stringify({ id: rid(1400), kind: 'code', repoId: 'repo', prompt: 'Review the change.' }), deps);
  assert.equal(runs, 1);
});

test('the daemon refuses unready provider work even if a client bypasses its UI gate', async () => {
  const { deps, sent } = harness();
  let runs = 0;
  deps.codeHandler = async () => {
    runs++;
  };
  deps.runtime = () => ({
    protocol: 1,
    features: ['code'],
    permissions: ['coding'],
    defaults: { chat: 'claude', code: 'codex' },
    providers: {
      claude: {
        auth: 'login_required',
        allowance: 'unknown',
        problem: 'login',
      },
      codex: {
        auth: 'authenticated',
        allowance: 'exhausted',
        problem: 'allowance',
      },
    },
  });
  await dispatchRequest(
    JSON.stringify({
      id: rid(1001),
      kind: 'code',
      repoId: 'repo',
      prompt: 'edit fixture',
    }),
    deps,
  );
  assert.equal(runs, 0);
  assert.match(JSON.stringify(sent), /Codex allowance/);
  sent.length = 0;
  // Legacy handles are Claude even when the current coding default is Codex.
  await dispatchRequest(
    JSON.stringify({
      id: rid(1002),
      kind: 'code',
      repoId: 'repo',
      prompt: 'continue',
      resume: 'legacy-session',
    }),
    deps,
  );
  assert.equal(runs, 0);
  assert.match(JSON.stringify(sent), /Claude needs sign-in/);
});


test('project planning bypasses personal chat context and marks structured output', async () => {
  const context = { capturedAt: '2026-09-24T09:29:00.000Z', timeZone: 'Asia/Kolkata', organizationId: null, organizations: [] };
  let received: unknown;
  const { deps, sent } = harness({ askStream: (input) => { received = input; return streamOf([{ type: 'done', text: '{"status":"clarify","question":"Which organization?"}' }]); } });
  deps.askContext = async () => { throw new Error('Must not read personal context'); };
  await dispatchRequest(JSON.stringify({ kind: 'ask', id: rid(999), prompt: 'Create vacation', stream: true, projectPlan: context, resume: 'private-chat' }), deps);
  assert.equal((received as { resume?: string }).resume, undefined);
  assert.deepEqual((received as { projectPlan: unknown }).projectPlan, context);
  assert.ok(sent.some((frame) => (frame as { purpose?: string }).purpose === 'project-plan'));
});

test('an ask handed over from the other provider starts there with the conversation', async () => {
  let received: { prompt: string; provider?: string; resume?: string } | undefined;
  const { deps } = harness({ askStream: (input) => { received = input as typeof received; return streamOf([{ type: 'done', text: 'ok' }]); } });
  await dispatchRequest(JSON.stringify({
    kind: 'ask', id: rid(998), stream: true, prompt: 'and then?', provider: 'claude',
    handoff: { from: 'codex', transcript: '## You\n\nplan the trip' },
  }), deps);
  assert.equal(received?.provider, 'claude');
  assert.equal(received?.resume, undefined);
  assert.match(received!.prompt, /started with Codex/);
  assert.match(received!.prompt, /plan the trip/);
  assert.doesNotMatch(received!.prompt, /git status/, 'a chat handoff has no repository to check');
});

test('MCP status forwards workspace scope and keeps diagnostics off the wire', async () => {
  const { deps, sent } = harness();
  deps.mcpStatus = async (provider, context) => {
    assert.equal(provider, 'codex');
    assert.deepEqual(context, { repoId: 'project', workerId: 'worker', mode: 'worktree' });
    return [{ name: 'lucidity', status: 'connected', toolCount: 48 }];
  };
  await dispatchRequest(JSON.stringify({ id: rid(900), kind: 'mcp-status', provider: 'codex', context: { repoId: 'project', workerId: 'worker', mode: 'worktree' } }), deps);
  assert.deepEqual(sent.at(-1), { kind: 'mcp-status', requestId: rid(900), provider: 'codex', servers: [{ name: 'lucidity', status: 'connected', toolCount: 48 }] });
  deps.mcpStatus = async () => { throw new Error('secret provider config'); };
  await dispatchRequest(JSON.stringify({ id: rid(901), kind: 'mcp-status', provider: 'claude' }), deps);
  assert.deepEqual(sent.at(-1), { type: 'error', requestId: rid(901), message: 'Could not check MCP connections. Try again.' });
});

test('command discovery returns the selected provider catalog and surfaces failures', async () => {
  const { deps, sent } = harness();
  const commands = [
    { name: 'compact', description: 'Compact', argumentHint: '' },
  ];
  deps.commands = async (provider, context) => {
    assert.equal(provider, 'codex');
    assert.deepEqual(context, { repoId: 'project', workerId: 'worker', mode: 'worktree' });
    return commands;
  };
  await dispatchRequest(
    JSON.stringify({ id: rid(900), kind: 'commands', provider: 'codex', context: { repoId: 'project', workerId: 'worker', mode: 'worktree' } }),
    deps,
  );
  assert.deepEqual(sent, [
    { kind: 'commands', requestId: rid(900), provider: 'codex', commands },
  ]);
  deps.commands = async () => {
    throw new Error('Command discovery timed out.');
  };
  await dispatchRequest(
    JSON.stringify({ id: rid(901), kind: 'commands', provider: 'claude' }),
    deps,
  );
  assert.deepEqual(sent.at(-1), {
    type: 'error',
    requestId: rid(901),
    message: 'Command discovery timed out.',
  });
});

test('daily planning is isolated from chat context, resume and handoff', async () => {
  const dayPlan = { phase: 'extract', projects: [] };
  let received: any;
  const { deps, sent } = harness({ askStream: (input) => { received = input; return streamOf([{ type: 'done', text: '{"actions":[],"questions":[]}' }]); } });
  deps.askContext = async () => { throw new Error('Must not read personal context'); };
  await dispatchRequest(JSON.stringify({ kind: 'ask', id: rid(997), prompt: 'Clean my room', stream: true, dayPlan,
    resume: 'private-chat', handoff: { from: 'codex', transcript: 'Private chat' } }), deps);
  assert.equal(received.resume, undefined);
  assert.equal(received.prompt, 'Clean my room');
  assert.deepEqual(received.dayPlan, dayPlan);
  assert.ok(sent.every((frame) => (frame as { purpose?: string }).purpose === 'day-plan'));
});


test('update pause rejects new room work without overwriting an accepted receipt', async () => {
  const store = tmpStore(), { deps, sent } = harness({}, store);
  deps.admission = new WorkAdmission();
  deps.recordAcceptance = true;
  const id = rid(1200);
  store.append(id, { type: 'accepted', requestId: id });
  const before = store.read(id);
  deps.send = (frame) => { throw new Error(`Rejected work must not be logged: ${JSON.stringify(frame)}`); };
  let executed = false;
  deps.codeHandler = async () => { executed = true; };
  await dispatchRequest(JSON.stringify({ id, kind: 'code', repoId: 'repo', prompt: 'work' }), deps);
  assert.equal(executed, false);
  assert.deepEqual(store.read(id), before);
  assert.equal((sent.at(-1) as { code: string }).code, 'daemon_updating');
});

test('room cancellation remains available while an update waits for turn teardown', async () => {
  const store = tmpStore(), { deps, sent } = harness({}, store);
  const admission = deps.admission = new WorkAdmission();
  admission.resume();
  deps.inFlight = new Map();
  deps.recordAcceptance = true;
  let started!: () => void, release!: () => void;
  const running = new Promise<void>((resolve) => { started = resolve; });
  const teardown = new Promise<void>((resolve) => { release = resolve; });
  deps.codeHandler = async (_req, ctx) => {
    started();
    await new Promise<void>((resolve) => ctx.signal!.addEventListener('abort', () => resolve(), { once: true }));
    await teardown;
  };
  const id = rid(1201);
  const work = dispatchRequest(JSON.stringify({ id, kind: 'code', repoId: 'repo', prompt: 'work' }), deps);
  await running;
  let drained = false;
  const drain = admission.pause().then(() => { drained = true; });
  await dispatchRequest(JSON.stringify({ id: rid(1202), kind: 'cancel', targetId: id }), deps);
  assert.equal(drained, false);
  release();
  await work;
  await drain;
  assert.equal(sent.some((frame: any) => frame.type === 'cancelled' && frame.requestId === id), true);
  assert.equal(admission.activeCount, 0);
});


test('steering into a linked reply returns the safe queue fallback receipt without delivering input', async () => {
  const logs = tmpStore();
  const { deps, sent } = harness({}, logs);
  const target = { id: rid(1495), senderKind: 'agent' as const, kind: 'code' as const, repoId: 'repo',
    workerId: rid(1496), mode: 'worktree' as const, prompt: 'Worker replied', agentContinuationOf: rid(1494), stream: true };
  logs.runtime.accept(target);
  let calls = 0;
  deps.controls = new AgentControls([{ name: 'fixture', run: async () => assert.fail(), steer: async () => { calls++; } }]);
  const request = { id: rid(1497), kind: 'steer', targetId: target.id, prompt: 'Delegate another task' };
  for (let i = 0; i < 2; i++) {
    await dispatchRequest(JSON.stringify(request), deps);
    assert.deepEqual(sent.at(-1), { kind: 'control', requestId: request.id, accepted: false,
      message: 'This turn cannot accept a correction now. Queue a new message instead.' });
  }
  assert.equal(calls, 0);
});

test('image steering survives wire parsing and delivery retries without duplicate input', async () => {
  const logs = tmpStore();
  const { deps, sent } = harness({}, logs);
  const target = { id: rid(1499), senderKind: 'human' as const, kind: 'code' as const, repoId: 'repo', workerId: rid(1498), mode: 'worktree' as const, prompt: 'Start', stream: true };
  logs.runtime.accept(target);
  let recorded = false;
  deps.workspaces = { recordOverviewSteering: () => { recorded = true; } } as unknown as WorkspaceRegistry;
  deps.send = frame => { if ((frame as any).historyScope) assert.ok(recorded, 'persist before notifying clients'); sent.push(frame); };
  const calls: unknown[] = [];
  deps.controls = new AgentControls([{ name: 'fixture', run: async () => assert.fail('Must steer the active turn'),
    steer: async (...args) => { calls.push(args); },
  }]);
  const images = [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
  const request = { id: rid(1500), kind: 'steer', targetId: rid(1499), prompt: 'Look here', images };
  await dispatchRequest(JSON.stringify(request), deps);
  await dispatchRequest(JSON.stringify(request), deps);
  assert.deepEqual(calls, [[request.targetId, request.prompt, images]]);
  assert.equal((sent.at(-1) as any).accepted, true);
  assert.deepEqual((sent.at(-1) as any).historyScope, { kind: 'code', repoId: 'repo', workerId: target.workerId, mode: 'worktree' });
  await dispatchRequest(JSON.stringify({ ...request, images: [{ ...images[0], dataBase64: 'changed' }] }), deps);
  assert.equal((sent.at(-1) as any).accepted, false);
  assert.equal((sent.at(-1) as any).historyScope, undefined);
  assert.equal(calls.length, 1);
});

test('file chunks return correlated receipts without executing a chat turn', async () => {
  const { deps, sent } = harness();
  const commands: unknown[] = [];
  deps.attachments = { command: async (command: unknown) => { commands.push(command); return { fileId: rid(1600), offset: 3, ready: false }; } } as any;
  deps.codeHandler = async () => assert.fail('Uploads must not start a coding turn');
  await dispatchRequest(JSON.stringify({ id: rid(1601), kind: 'file-upload', command: { action: 'chunk', fileId: rid(1600), offset: 0, base64: 'YWJj' } }), deps);
  assert.equal(commands.length, 1);
  assert.deepEqual(sent[0], { kind: 'file-upload', requestId: rid(1601), receipt: { fileId: rid(1600), offset: 3, ready: false } });
});

test('reply metadata survives wire validation and dispatch to the coding handler', async () => {
  const { deps } = harness();
  const replyTo = { version: 1, conversationId: 'conversation', messageId: rid(1), requestId: rid(1), kind: 'reply', revision: 'a'.repeat(64) };
  const seen: unknown[] = [];
  deps.codeHandler = async req => { seen.push(req.replyTo); };
  await dispatchRequest(JSON.stringify({ id: rid(901), kind: 'code', repoId: 'r', mode: 'in-place', prompt: 'Explain that', replyTo }), deps);
  assert.deepEqual(seen, [replyTo]);
});

async function finishedUpload(store: AttachmentStore, id: string, bytes: Buffer, name: string, mediaType: string) {
  const metadata = { fileId: id, name, mediaType, size: bytes.length, md5: createHash('md5').update(bytes).digest('hex') };
  await store.command({ action: 'start', ...metadata });
  await store.command({ action: 'chunk', fileId: id, offset: 0, base64: bytes.toString('base64') });
  await store.command({ action: 'finish', fileId: id });
  return metadata;
}

test('accepted requests bind their uploads, carry references, and serve bound reads and deletes only', async () => {
  const logs = tmpStore(), { deps, sent } = harness({}, logs);
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachments-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AttachmentStore(root, { previews: false });
  deps.attachments = store; deps.recordAcceptance = true;
  deps.codeHandler = async () => {};
  deps.runtime = () => computerRuntime({
    config: { repoRoots: [], repos: [{ id: 'repo', path: root }], capabilities: { tasks: false, memory: false } },
    attachments: store, codeHandler: deps.codeHandler,
    providerHealth: () => ({ claude: { auth: 'authenticated', allowance: 'available' }, codex: { auth: 'authenticated', allowance: 'available' } }),
  } as unknown as RoomClientOptions);
  const bytes = Buffer.from('%PDF-1.4 minutes');
  const metadata = await finishedUpload(store, rid(1700), bytes, 'Minutes.pdf', 'application/pdf');
  const request = { id: rid(1701), kind: 'code', repoId: 'repo', prompt: 'Summarise', uploadedFiles: [metadata.fileId] };
  const read = (id: number, requestId: string, offset: number, length: number) =>
    dispatchRequest(JSON.stringify({ id: rid(id), kind: 'attachment-read', command: { attachmentId: metadata.fileId, requestId, offset, length } }), deps);
  await read(1702, request.id, 0, 16);
  assert.match((sent.at(-1) as any).message, /not part of that conversation/, 'nothing is readable before acceptance');
  await dispatchRequest(JSON.stringify(request), deps);
  const accepted = sent.find((frame: any) => frame.type === 'accepted') as any;
  assert.ok(accepted, JSON.stringify(sent));
  assert.deepEqual(accepted.attachments.map((item: any) => [item.id, item.name, item.origin, item.size]), [[metadata.fileId, 'Minutes.pdf', 'upload', bytes.length]]);
  assert.deepEqual(logs.runtime.attachments(request.id).map(item => item.id), [metadata.fileId]);
  assert.deepEqual(logs.runtime.fileNames(logs.runtime.command(request.id)!), ['Minutes.pdf']);
  await read(1703, request.id, 4, 5);
  const slice = sent.at(-1) as any;
  assert.equal(slice.kind, 'attachment-read');
  assert.equal(Buffer.from(slice.result.base64, 'base64').toString(), '-1.4 ');
  assert.equal(slice.result.eof, false);
  const peerId = rid(1780);
  let available = true;
  const deliveries: string[] = [];
  deps.attachmentPeers = {
    async answer(id, computer, offer) {
      assert.deepEqual([id, computer, offer], [peerId, 'mac', 'offer']);
      return 'answer';
    },
    send(peer, id, base64) {
      assert.equal(peer, peerId);
      if (!available) return false;
      deliveries.push(Buffer.from(base64, 'base64').toString());
      return true;
    },
  };
  await dispatchRequest(JSON.stringify({ id: peerId, kind: 'attachment-peer', computerId: 'mac', offer: 'offer' }), deps);
  assert.equal((sent.at(-1) as any).answer, 'answer');
  const peerRead = (id: number, requestId: string) => dispatchRequest(JSON.stringify({
    id: rid(id), kind: 'attachment-read', peerId, command: { attachmentId: metadata.fileId, requestId, offset: 4, length: 5 },
  }), deps);
  await peerRead(1781, request.id);
  assert.equal((sent.at(-1) as any).direct, true);
  assert.equal((sent.at(-1) as any).result.base64, '');
  assert.deepEqual(deliveries, ['-1.4 ']);
  await peerRead(1782, rid(1799));
  assert.match((sent.at(-1) as any).message, /not part/);
  available = false;
  await peerRead(1783, request.id);
  assert.deepEqual(sent.at(-1), { ...slice, requestId: rid(1783) });
  available = true;
  await read(1704, rid(1799), 0, 5);
  assert.match((sent.at(-1) as any).message, /not part/, 'another request id opens nothing');
  await dispatchRequest(JSON.stringify({ id: rid(1705), kind: 'attachment-delete', command: { attachmentId: metadata.fileId, requestId: request.id } }), deps);
  const removed = sent.at(-1) as any;
  assert.equal(removed.kind, 'attachment-delete');
  assert.equal(removed.attachment.deleted, true);
  assert.equal(logs.runtime.attachments(request.id)[0]!.deleted, true, 'history references carry the tombstone');
  await peerRead(1784, request.id);
  assert.deepEqual(deliveries, ['-1.4 '], 'unrelated and deleted turns never reach the peer');
  assert.match((sent.at(-1) as any).message, /deleted/);
  await read(1706, request.id, 0, 5);
  assert.match((sent.at(-1) as any).message, /deleted/);
  sent.length = 0;
  await dispatchRequest(JSON.stringify(request), deps);
  assert.equal((sent[0] as any).type, 'accepted', 'a replayed acceptance never rereads the deleted upload');
});

test('ask requests accept prepared images and pass them to the model as vision inputs', async () => {
  const logs = tmpStore();
  let seen: unknown;
  const { deps, sent } = harness({ ask: async (input: any) => { seen = input.images; return { text: 'A red square', sessionId: 's', costUsd: 0 }; } } as any, logs);
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachments-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AttachmentStore(root, { previews: false });
  deps.attachments = store; deps.recordAcceptance = true;
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const metadata = await finishedUpload(store, rid(1710), png, 'Square.png', 'image/png');
  await dispatchRequest(JSON.stringify({ id: rid(1711), kind: 'ask', prompt: 'What colour?', uploadedImages: [metadata.fileId] }), deps);
  assert.deepEqual(seen, [{ name: 'Square.png', mediaType: 'image/png', dataBase64: png.toString('base64') }]);
  const accepted = sent.find((frame: any) => frame.type === 'accepted') as any;
  assert.equal(accepted.attachments[0].id, metadata.fileId);
  assert.equal((sent.at(-1) as any).text, 'A red square');
  await dispatchRequest(JSON.stringify({ id: rid(1712), kind: 'attachment-read', command: { attachmentId: metadata.fileId, requestId: rid(1711), offset: 0, length: 8 } }), deps);
  assert.equal(Buffer.from((sent.at(-1) as any).result.base64, 'base64').equals(png), true);
});

test('videos are adopted into the attachment store when the turn that carries them is accepted', async () => {
  const logs = tmpStore(), { deps, sent } = harness({}, logs);
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachments-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const clip = join(root, 'clip.mp4'), bytes = Buffer.from('mp4 bytes');
  writeFileSync(clip, bytes);
  deps.attachments = new AttachmentStore(root, { previews: false }); deps.recordAcceptance = true;
  deps.videos = { resolve: async (id: string) => { assert.equal(id, rid(1720)); return { path: clip, name: 'Bug.mp4' }; } } as any;
  deps.codeHandler = async () => {};
  await dispatchRequest(JSON.stringify({ id: rid(1721), kind: 'code', repoId: 'repo', prompt: 'Watch this', videos: [rid(1720)] }), deps);
  const accepted = sent.find((frame: any) => frame.type === 'accepted') as any;
  assert.deepEqual(accepted.attachments.map((item: any) => [item.id, item.name, item.mediaType, item.size]), [[rid(1720), 'Bug.mp4', 'video/mp4', bytes.length]]);
  rmSync(clip);
  await dispatchRequest(JSON.stringify({ id: rid(1722), kind: 'attachment-read', command: { attachmentId: rid(1720), requestId: rid(1721), offset: 0, length: 64 } }), deps);
  assert.equal(Buffer.from((sent.at(-1) as any).result.base64, 'base64').equals(bytes), true, 'the clip outlives the video cache copy');
});

test('ask refuses documents before acceptance without the chat agent and reads them with it', async () => {
  const logs = tmpStore();
  const prompts: string[] = [];
  const { deps, sent } = harness({ ask: async (input: any) => { prompts.push(input.prompt); return { text: 'Read it', sessionId: 's', costUsd: 0 }; } } as any, logs);
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachments-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AttachmentStore(root, { previews: false });
  deps.attachments = store; deps.recordAcceptance = true;
  const metadata = await finishedUpload(store, rid(1730), Buffer.from('%PDF-1.4 agenda'), 'Agenda.pdf', 'application/pdf');
  const request = { id: rid(1731), kind: 'ask', prompt: 'What is on the agenda?', uploadedFiles: [metadata.fileId] };
  deps.askAttachments = { enabled: false };
  await dispatchRequest(JSON.stringify(request), deps);
  assert.match((sent.at(-1) as any).message, /only look at photos/, 'a usable refusal, not a model run');
  assert.equal(logs.runtime.command(request.id), undefined, 'refused before acceptance');
  assert.equal(prompts.length, 0);
  deps.askAttachments = { enabled: true, context: ids => store.context(ids) };
  await dispatchRequest(JSON.stringify(request), deps);
  assert.ok(logs.runtime.command(request.id));
  assert.equal(prompts.length, 1, JSON.stringify(sent.slice(-3)));
  assert.match(prompts[0]!, /What is on the agenda\?\n\nAttached files [\s\S]*"Agenda.pdf" \(application\/pdf, 15 bytes\)/);
  assert.deepEqual(logs.runtime.fileNames(logs.runtime.command(request.id)!), ['Agenda.pdf']);
  const accepted = sent.find((frame: any) => frame.type === 'accepted') as any;
  assert.equal(accepted.attachments[0].name, 'Agenda.pdf');
  await dispatchRequest(JSON.stringify({ id: rid(1732), kind: 'attachment-read', command: { attachmentId: metadata.fileId, requestId: request.id, offset: 0, length: 4 } }), deps);
  assert.equal(Buffer.from((sent.at(-1) as any).result.base64, 'base64').toString(), '%PDF');
  await dispatchRequest(JSON.stringify({ id: rid(1733), kind: 'ask', prompt: 'Plan', uploadedFiles: [metadata.fileId],
    projectPlan: { capturedAt: '2026-11-22T10:00:00.000Z', timeZone: 'UTC', organizationId: null, organizations: [] } }), deps);
  assert.match((sent.at(-1) as any).message, /Planning requests take photos only/);
});

test('steering uploads bind to the target turn, appear in its history and follow deletions', async () => {
  const logs = tmpStore(), { deps, sent } = harness({}, logs);
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachments-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AttachmentStore(root, { previews: false });
  deps.attachments = store;
  const target = { id: rid(1740), senderKind: 'human' as const, kind: 'code' as const, repoId: 'repo', workerId: rid(1741), mode: 'worktree' as const, prompt: 'Start', stream: true };
  logs.runtime.accept(target);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const image = await finishedUpload(store, rid(1742), png, 'Mock.png', 'image/png');
  const doc = await finishedUpload(store, rid(1743), Buffer.from('spec text'), 'Spec.md', 'text/markdown');
  const recorded: unknown[] = [];
  deps.workspaces = { recordOverviewSteering: (...args: unknown[]) => { recorded.push(args); } } as unknown as WorkspaceRegistry;
  const calls: unknown[] = [];
  deps.controls = new AgentControls([{ name: 'fixture', run: async () => assert.fail('Must steer the active turn'), steer: async (...args) => { calls.push(args); } }]);
  await dispatchRequest(JSON.stringify({ id: rid(1744), kind: 'steer', targetId: target.id, prompt: 'Match this mock', uploadedImages: [image.fileId], uploadedFiles: [doc.fileId] }), deps);
  assert.equal((sent.at(-1) as any).accepted, true);
  const [targetId, prompt, images] = calls[0] as [string, string, unknown[]];
  assert.equal(targetId, target.id);
  assert.match(prompt, /Match this mock\n\nAttached files [\s\S]*"Spec.md"/);
  assert.deepEqual(images, [{ name: 'Mock.png', mediaType: 'image/png', dataBase64: png.toString('base64') }]);
  const [, steerId, savedPrompt, , , attachments] = recorded[0] as [string, string, string, unknown, unknown, Array<{ id: string }>];
  assert.equal(steerId, rid(1744)); assert.equal(savedPrompt, 'Match this mock');
  assert.deepEqual(attachments.map(item => item.id), [image.fileId, doc.fileId]);
  await dispatchRequest(JSON.stringify({ id: rid(1745), kind: 'attachment-read', command: { attachmentId: doc.fileId, requestId: target.id, offset: 0, length: 9 } }), deps);
  assert.equal(Buffer.from((sent.at(-1) as any).result.base64, 'base64').toString(), 'spec text', 'steering attachments read with the target run id');
  await dispatchRequest(JSON.stringify({ id: rid(1746), kind: 'steer', targetId: target.id, prompt: 'Missing', uploadedFiles: [rid(1799)] }), deps);
  assert.equal((sent.at(-1) as any).accepted, false);
  assert.match((sent.at(-1) as any).message, /no longer on the computer/);
  assert.equal(calls.length, 1, 'an unresolvable attachment never reaches the model');
});

test('attachment sessions are minted for relay-authenticated devices', async () => {
  const { deps, sent } = harness();
  await dispatchRequest(JSON.stringify({ id: rid(1750), kind: 'attachment-session' }), deps);
  assert.match((sent.at(-1) as any).message, /Update Lucidity/);
  const { AttachmentSessions } = await import('../attachments/sessions.js');
  deps.attachmentSessions = new AttachmentSessions();
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachment-session-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  deps.attachments = new AttachmentStore(root, { previews: false });
  deps.runtime = () => computerRuntime({
    config: { repoRoots: [], repos: [], capabilities: { tasks: false, memory: false } },
    attachments: deps.attachments,
  } as unknown as RoomClientOptions);
  await dispatchRequest(JSON.stringify({ id: rid(1751), kind: 'attachment-session' }), deps);
  const reply = sent.at(-1) as any;
  assert.equal(reply.kind, 'attachment-session');
  assert.equal(deps.attachmentSessions.verify(reply.token), true);
  assert.equal(new Date(reply.expiresAt).getTime() > Date.now(), true);

  const runtime = deps.runtime();
  deps.runtime = () => ({ ...runtime, features: runtime.features.filter(feature => feature !== 'chat-attachments') });
  const command = { attachmentId: rid(1752), requestId: rid(1753) };
  for (const kind of ['attachment-session', 'attachment-read', 'attachment-delete']) {
    sent.length = 0;
    await dispatchRequest(JSON.stringify({ id: rid(1754), kind, ...(kind === 'attachment-session' ? {}
      : { command: kind === 'attachment-read' ? { ...command, offset: 0, length: 8 } : command }) }), deps);
    assert.equal(sent.length, 1);
    assert.match((sent.at(-1) as any).message, /Computer update required/, `${kind} still requires advertised attachment support`);
  }
});

test('an accepted frame never names an attachment a device cannot read yet, and a failed acceptance releases it', async () => {
  const logs = tmpStore(), { deps, sent } = harness({}, logs);
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachments-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AttachmentStore(root, { previews: false });
  deps.attachments = store; deps.recordAcceptance = true; deps.codeHandler = async () => {};
  const metadata = await finishedUpload(store, rid(1760), Buffer.from('bound first'), 'Notes.txt', 'text/plain');
  const readable: Promise<unknown>[] = [];
  deps.sendRaw = frame => {
    const event = frame as any;
    if (event.type === 'accepted') readable.push(store.read({ attachmentId: metadata.fileId, requestId: event.requestId, offset: 0, length: 5 }, () => true));
    sent.push(frame);
  };
  await dispatchRequest(JSON.stringify({ id: rid(1761), kind: 'code', repoId: 'repo', prompt: 'Direct', uploadedFiles: [metadata.fileId] }), deps);
  const queue = new DurableTurnQueue({ dir: logs.queueDirectory(), logs, lanes: new LaneQueue(), sendRaw: deps.sendRaw,
    execute: async () => assert.fail('Binding checks never run a turn') });
  queue.stop(); deps.turnQueue = queue;
  await dispatchRequest(JSON.stringify({ id: rid(1762), kind: 'code', repoId: 'repo', prompt: 'Queued', queue: true, stream: true, uploadedFiles: [metadata.fileId] }), deps);
  assert.equal(readable.length, 2, 'both acceptance paths emitted an accepted frame');
  for (const read of readable) assert.equal(Buffer.from(((await read) as any).base64, 'base64').toString(), 'bound');
  const rejected = { id: rid(1763), kind: 'code', repoId: 'repo', prompt: 'After a ghost', queue: true, stream: true, uploadedFiles: [metadata.fileId], afterRequestId: rid(1799) };
  await dispatchRequest(JSON.stringify(rejected), deps);
  assert.match((sent.at(-1) as any).message, /preceding turn/);
  await assert.rejects(store.read({ attachmentId: metadata.fileId, requestId: rejected.id, offset: 0, length: 1 }, () => true), /not part/, 'a refused acceptance leaves no reference behind');
  const manifest = JSON.parse(readFileSync(join(root, metadata.fileId, 'manifest.json'), 'utf8'));
  manifest.refs = [];
  writeFileSync(join(root, metadata.fileId, 'manifest.json'), JSON.stringify(manifest));
  await store.reconcile(logs.runtime.attachmentBindings());
  assert.deepEqual(JSON.parse(readFileSync(join(root, metadata.fileId, 'manifest.json'), 'utf8')).refs.sort(), [rid(1761), rid(1762)].sort(), 'startup rebinding restores every accepted reference');
});

test('a rejected steer releases only the bindings it created and keeps the turn’s own attachments readable', async () => {
  const logs = tmpStore(), { deps, sent } = harness({}, logs);
  const root = mkdtempSync(join(tmpdir(), 'lucid-attachments-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AttachmentStore(root, { previews: false });
  deps.attachments = store; deps.recordAcceptance = true; deps.codeHandler = async () => {};
  const owned = await finishedUpload(store, rid(1770), Buffer.from('owned by the turn'), 'Spec.md', 'text/markdown');
  const extra = await finishedUpload(store, rid(1771), Buffer.from('steer only'), 'Extra.md', 'text/markdown');
  const target = { id: rid(1772), kind: 'code', repoId: 'repo', prompt: 'Build', uploadedFiles: [owned.fileId] };
  await dispatchRequest(JSON.stringify(target), deps);
  assert.ok(logs.runtime.command(target.id));
  deps.controls = undefined; // live controls unavailable: the steer is refused after resolution
  await dispatchRequest(JSON.stringify({ id: rid(1773), kind: 'steer', targetId: target.id, prompt: 'Also read these', uploadedFiles: [owned.fileId, extra.fileId] }), deps);
  assert.equal((sent.at(-1) as any).accepted, false);
  const read = (attachmentId: string) => store.read({ attachmentId, requestId: target.id, offset: 0, length: 5 }, () => true);
  assert.equal(Buffer.from((await read(owned.fileId)).base64, 'base64').toString(), 'owned', 'the accepted reference survives the refused steer');
  await assert.rejects(read(extra.fileId), /not part/, 'only the new binding is released');
});

test('an ask passes its model and effort to the chat harness', async () => {
  const seen: unknown[] = [];
  const { deps } = harness({
    askStream: (input) => {
      seen.push(input.modelPreferences);
      return (async function* () { yield { type: 'done', text: 'ok' } as ExecutorStreamEvent; })();
    },
  });
  const modelPreferences = { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' };
  await dispatchRequest(JSON.stringify({ id: rid(901), kind: 'ask', prompt: 'hi', stream: true, provider: 'codex', modelPreferences }), deps);
  await dispatchRequest(JSON.stringify({ id: rid(902), kind: 'ask', prompt: 'hi', stream: true }), deps);
  assert.deepEqual(seen, [modelPreferences, undefined]);
});

test('account usage travels through the authenticated request handler and redacts failures', async () => {
  const { deps, sent } = harness({});
  const query = { repoId: 'demo', provider: 'codex' } as const;
  deps.accountUsage = async input => { assert.deepEqual(input, query); throw Error('private profile path'); };
  await dispatchRequest(JSON.stringify({ id: rid(992), kind: 'account-usage', query }), deps);
  assert.deepEqual(sent, [{ type: 'error', requestId: rid(992), message: 'Could not verify usage for this workspace.' }]);
});
