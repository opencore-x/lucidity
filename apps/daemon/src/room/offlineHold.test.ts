import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import type { HarnessRequest } from '@lucidity/shared';
import { LaneQueue } from '../queue.js';
import { TurnLogStore } from '../turnLog.js';
import { EXPIRED_MESSAGE, WAITING_MESSAGE, type TurnHold } from './offlineHold.js';
import { DurableTurnQueue, QUEUE_EMPTY_MARKER } from './turnQueue.js';

type CodeRequest = Extract<HarnessRequest, { kind: 'code' }>;

async function until(check: () => boolean) {
  for (let i = 0; i < 600 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(check(), 'condition completed');
}
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function fixture(t: TestContext, options: { expiryMs?: number; certain?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-offline-hold-'));
  const logs = new TurnLogStore({ dir });
  const state = { online: false, probes: 0, attempts: [] as string[], ran: [] as string[], frames: [] as any[] };
  const create = () => new DurableTurnQueue({
    dir: logs.queueDirectory(), logs, lanes: new LaneQueue(),
    sendRaw: frame => { state.frames.push(frame); },
    offline: { unitMs: 4, expiryMs: options.expiryMs, reachable: async () => { state.probes++; return state.online; } },
    execute: async (req, hold?: TurnHold) => {
      state.attempts.push(req.prompt);
      if (!state.online) {
        if (await hold!({ provider: 'claude', certain: options.certain ?? true })) return;
        logs.append(req.id, { type: 'error', requestId: req.id, message: 'Could not connect.' });
        return;
      }
      // Three messages at once also start a batch, whose closing marker is not one of them.
      if (req.prompt !== QUEUE_EMPTY_MARKER) state.ran.push(req.prompt);
      logs.append(req.id, { type: 'done', requestId: req.id, text: 'Done', sessionId: `session-${req.prompt}` });
    },
  });
  let queue = create();
  let previous: string | undefined;
  t.after(() => { queue.stop(); rmSync(dir, { recursive: true, force: true }); });
  return {
    logs, state,
    get queue() { return queue; },
    restart() { queue.stop(); queue = create(); queue.wake(); },
    send(prompt: string) {
      const request: CodeRequest = { id: uuidv7(), kind: 'code', senderKind: 'human', repoId: 'repo', mode: 'worktree',
        prompt, queue: true, stream: true, ...(previous ? { afterRequestId: previous } : {}) };
      previous = request.id;
      queue.enqueue(request);
      return request.id;
    },
    last: (id: string) => state.frames.filter(frame => frame.requestId === id).at(-1),
    terminals: (id: string) => logs.read(id).frames.filter(frame => ['done', 'error', 'cancelled'].includes(String(frame.type))),
  };
}

test('a message that cannot reach its provider waits and runs once, ahead of the ones behind it', async t => {
  const f = fixture(t);
  const a = f.send('A'), b = f.send('B'), c = f.send('C');
  await until(() => f.last(a)?.waiting === 'connection');
  assert.equal(f.last(a).message, WAITING_MESSAGE);
  assert.equal(f.last(a).state, 'queued');
  const d = f.send('D');
  assert.equal(f.last(d).message, WAITING_MESSAGE);
  assert.equal(f.last(d).waiting, undefined);
  await pause(150);
  assert.deepEqual(f.state.attempts, ['A'], 'it probes while waiting instead of running the turn again');
  assert.ok(f.state.probes > 1);
  assert.deepEqual([a, b, c].flatMap(f.terminals), []);
  f.state.online = true;
  await until(() => f.terminals(d).length === 1);
  assert.deepEqual(f.state.ran, ['A', 'B', 'C', 'D']);
  assert.equal(f.state.frames.filter(frame => frame.requestId === d && frame.type === 'queue_state').at(-1).message, undefined);
  assert.deepEqual([a, b, c].map(id => f.terminals(id).map(frame => frame.type)), [['done'], ['done'], ['done']]);
  assert.equal(f.logs.read(a).frames.filter(frame => frame.type === 'accepted').length, 1);
});

test('a waiting message can be edited, reordered and stopped', async t => {
  const f = fixture(t);
  const a = f.send('A'), b = f.send('B');
  await until(() => f.last(a)?.waiting === 'connection');
  assert.equal(f.queue.draft(a).text, 'A');
  f.queue.reorder(b, [a, b], a);
  await until(() => f.last(b)?.waiting === 'connection');
  assert.equal(await f.queue.cancelWaiting(b), true);
  await until(() => f.last(a)?.waiting === 'connection');
  f.state.online = true;
  await until(() => f.terminals(a).length === 1);
  assert.deepEqual(f.state.ran, ['A']);
  assert.deepEqual(f.terminals(b).map(frame => frame.type), ['cancelled']);
  assert.equal(await f.queue.cancelWaiting(a), false);
});

test('a waiting message survives a restart and still runs once', async t => {
  const f = fixture(t);
  const a = f.send('A'), b = f.send('B');
  await until(() => f.last(a)?.waiting === 'connection');
  f.state.frames.length = 0;
  f.restart();
  await until(() => f.last(a)?.waiting === 'connection');
  await pause(100);
  assert.deepEqual(f.state.attempts, ['A']);
  f.state.online = true;
  await until(() => f.terminals(b).length === 1);
  assert.deepEqual(f.state.ran, ['A', 'B']);
  assert.equal(f.terminals(a).length, 1);
});

test('after the limit it stays queued and paused until someone resumes it', async t => {
  const f = fixture(t, { expiryMs: 60 });
  const a = f.send('A'), b = f.send('B');
  await until(() => f.last(a)?.message === EXPIRED_MESSAGE);
  assert.equal(f.last(a).paused, true);
  f.state.online = true;
  await pause(120);
  assert.deepEqual(f.state.ran, [], 'a returning connection does not run a day-old message by itself');
  assert.deepEqual([a, b].flatMap(f.terminals), []);
  f.restart();
  await pause(60);
  assert.deepEqual(f.state.ran, []);
  await f.queue.control(a, 'resume');
  await until(() => f.terminals(b).length === 1);
  assert.deepEqual(f.state.ran, ['A', 'B']);
});

test('a failure that might be the account fails at once while the provider is reachable', async t => {
  const f = fixture(t, { certain: false });
  f.state.online = true;
  const queue = f.queue as unknown as { deps: { execute: (req: CodeRequest, hold?: TurnHold) => Promise<void> } };
  let held: boolean | undefined;
  queue.deps.execute = async (req, hold) => {
    held = await hold!({ provider: 'codex', certain: false });
    f.logs.append(req.id, { type: 'error', requestId: req.id, message: 'workspace routing discovery failed' });
  };
  const a = f.send('A');
  await until(() => f.terminals(a).length === 1);
  assert.equal(held, false);
});
