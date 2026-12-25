import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import type { HarnessRequest } from '@lucidity/shared';
import { LaneQueue } from '../queue.js';
import { TurnLogStore } from '../turnLog.js';
import { CONNECTION_LOST, LOST_MESSAGE } from './offlineHold.js';
import { DurableTurnQueue, QUEUE_EMPTY_MARKER } from './turnQueue.js';

type CodeRequest = Extract<HarnessRequest, { kind: 'code' }>;

async function until(check: () => boolean) {
  for (let i = 0; i < 600 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(check(), 'condition completed');
}
const pause = () => new Promise(resolve => setTimeout(resolve, 60));

function fixture(t: TestContext, failure: { code?: string } = { code: CONNECTION_LOST }) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-connection-lost-'));
  const logs = new TurnLogStore({ dir });
  const state = { ran: [] as string[], resumed: [] as (string | undefined)[], frames: [] as any[], fail: () => {} };
  const create = () => new DurableTurnQueue({
    dir: logs.queueDirectory(), logs, lanes: new LaneQueue(),
    sendRaw: frame => { state.frames.push(frame); },
    execute: async req => {
      if (req.prompt === QUEUE_EMPTY_MARKER) return void logs.append(req.id, { type: 'done', requestId: req.id, text: '', sessionId: 's' });
      state.ran.push(req.prompt);
      state.resumed.push(req.resume);
      if (req.prompt === 'A') {
        // Holds the turn open until the test has queued what goes behind it.
        logs.append(req.id, { type: 'session', requestId: req.id, sessionId: 'session-A' });
        await new Promise<void>(resolve => { state.fail = resolve; });
        logs.append(req.id, { type: 'error', requestId: req.id, message: 'Lost.', ...failure });
        return;
      }
      logs.append(req.id, { type: 'done', requestId: req.id, text: 'Done', sessionId: `session-${req.prompt}` });
    },
  });
  let queue = create();
  t.after(() => { queue.stop(); rmSync(dir, { recursive: true, force: true }); });
  const terminals = (id: string) => logs.read(id).frames.filter(frame => ['done', 'error', 'cancelled'].includes(String(frame.type)));
  return {
    logs, state, terminals,
    get queue() { return queue; },
    restart() { queue.stop(); queue = create(); queue.wake(); },
    send(prompt: string, after?: string) {
      const request: CodeRequest = { id: uuidv7(), kind: 'code', senderKind: 'human', repoId: 'repo', mode: 'worktree',
        prompt, queue: true, stream: true, ...(after ? { afterRequestId: after } : {}) };
      queue.enqueue(request);
      return request.id;
    },
    async lose(a: string) {
      await until(() => state.ran.includes('A'));
      state.fail();
      await until(() => terminals(a).length === 1);
      await pause();
    },
    last: (id: string) => state.frames.filter(frame => frame.requestId === id).at(-1),
  };
}

test('messages behind a lost turn wait for the person, then run once in its session', async t => {
  const f = fixture(t);
  const a = f.send('A'), b = f.send('B', a), c = f.send('C', b), d = f.send('D', c);
  await f.lose(a);
  assert.deepEqual(f.state.ran, ['A']);
  assert.deepEqual([b, c, d].flatMap(f.terminals), []);
  assert.deepEqual([b, c, d].map(id => [f.last(id).paused, f.last(id).message]), Array(3).fill([true, LOST_MESSAGE]));
  f.restart();
  await pause();
  assert.deepEqual(f.state.ran, ['A']);
  assert.equal(f.last(b).message, LOST_MESSAGE);
  await f.queue.control(b, 'resume');
  await until(() => f.terminals(d).length === 1);
  assert.deepEqual(f.state.ran, ['A', 'B', 'C', 'D']);
  assert.deepEqual(f.state.resumed.slice(1), ['session-A', 'session-B', 'session-C']);
  assert.deepEqual([b, c, d].map(id => f.terminals(id).map(frame => frame.type)), [['done'], ['done'], ['done']]);
});

test('held messages can be reordered and stopped, and removing the last one lifts the pause', async t => {
  const f = fixture(t);
  const a = f.send('A'), b = f.send('B', a), c = f.send('C', b), d = f.send('D', c);
  await f.lose(a);
  f.queue.reorder(c, [b, c, d], b);
  assert.equal(await f.queue.cancelWaiting(c), true);
  assert.equal(await f.queue.cancelWaiting(d), true);
  await pause();
  assert.deepEqual(f.state.ran, ['A']);
  assert.equal(await f.queue.cancelWaiting(b), true);
  const e = f.send('E');
  await until(() => f.terminals(e).length === 1);
  assert.deepEqual(f.state.ran, ['A', 'E']);
});

test('a message written during the lost turn but delivered after it is held too', async t => {
  const f = fixture(t);
  const a = f.send('A');
  await f.lose(a);
  const b = f.send('B', a);
  await pause();
  assert.deepEqual(f.state.ran, ['A']);
  assert.equal(f.last(b).message, LOST_MESSAGE);
  await f.queue.control(b, 'resume');
  await until(() => f.terminals(b).length === 1);
  assert.deepEqual(f.state.resumed, [undefined, 'session-A']);
});

test('a message written after seeing the loss runs as before', async t => {
  const f = fixture(t);
  const a = f.send('A');
  await f.lose(a);
  const b = f.send('B');
  await until(() => f.terminals(b).length === 1);
});

test('a restart after the error was saved but before the queue saw it still holds the followers', async t => {
  const f = fixture(t);
  const a = f.send('A'), b = f.send('B', a);
  await until(() => f.state.ran.includes('A'));
  f.queue.stop();
  f.logs.append(a, { type: 'error', requestId: a, message: 'Lost.', code: CONNECTION_LOST });
  f.restart();
  await pause();
  assert.deepEqual(f.state.ran, ['A']);
  assert.deepEqual(f.terminals(b), []);
  assert.equal(f.last(b).message, LOST_MESSAGE);
});

test('any other failure still fails the messages behind it', async t => {
  const f = fixture(t, {});
  const a = f.send('A'), b = f.send('B', a);
  await f.lose(a);
  await until(() => f.terminals(b).length === 1);
  assert.equal(f.terminals(b)[0]!.code, 'previous_failed');
});
