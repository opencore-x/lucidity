import type { BackgroundRelease } from '@lucidity/runtime';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import type { HarnessRequest } from '@lucidity/shared';
type CodeRequest = Extract<HarnessRequest, { kind: 'code' }>;
import { LaneQueue } from '../queue.js';
import { ProviderAccountStore } from '../providerAccounts/store.js';
import { RepositoryPolicy } from '../coding/repositoryPolicy.js';
import { createCodeOrigin, type CodeOrigin } from '../coding/codeOrigin.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { WorkAdmission } from '../updates/admission.js';
import { TurnLogStore } from '../turnLog.js';
import { DurableTurnQueue, QUEUE_EMPTY_MARKER } from './turnQueue.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
async function until(check: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(check(), 'condition completed');
}
function request(afterRequestId?: string): CodeRequest {
  return {
    id: uuidv7(),
    kind: 'code',
    senderKind: 'human',
    repoId: 'repo',
    mode: 'worktree',
    prompt: 'Do the next change',
    queue: true,
    stream: true,
    afterRequestId,
  };
}
function fixture(admission?: WorkAdmission, lanes?: LaneQueue, codeOrigin?: CodeOrigin) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-durable-queue-'));
  const logs = new TurnLogStore({ dir });
  const calls: CodeRequest[] = [];
  // Queue-empty markers are kept apart so ordering assertions read only the messages a test sent.
  const markers: CodeRequest[] = [];
  const received: any[] = [];
  let phoneConnected = true;
  const gates = new Map<string, ReturnType<typeof deferred>>();
  const failures = new Map<string, string>();
  /** Turns that answer and then only wait on a background job until released. */
  const jobs = new Map<string, { released: number; report?: (release?: BackgroundRelease) => void; stopped?: number }>();
  const settings = { value: 'default' };
  const queues: DurableTurnQueue[] = [];
  type Steer = (id: string, prompt: string, images?: CodeRequest['images']) => Promise<void>;
  const create = (steer?: Steer, steerLinkedReply?: Steer) => {
    const queue = new DurableTurnQueue({
      dir: logs.queueDirectory(),
      logs,
      lanes: lanes ?? new LaneQueue(),
      admission, codeOrigin,
      steer, steerLinkedReply,
      settings: () => settings.value,
      sendRaw: (frame) => {
        if (phoneConnected) received.push(frame);
      },
      execute: async (req, _hold, backgroundWait) => {
        (req.prompt === QUEUE_EMPTY_MARKER ? markers : calls).push(req as CodeRequest);
        const job = jobs.get(req.id);
        if (job) {
          logs.append(req.id, { type: 'session', requestId: req.id, sessionId: `session-${req.id}` });
          job.report = backgroundWait;
          backgroundWait!(() => { job.released++; gates.get(req.id)!.resolve(); return () => { job.stopped = (job.stopped ?? 0) + 1; }; });
        }
        await gates.get(req.id)?.promise;
        const failure = failures.get(req.id);
        if (failure) throw new Error(failure);
        logs.append(req.id, {
          type: 'done',
          requestId: req.id,
          text: 'Completed',
          sessionId: `session-${req.id}`,
        });
      },
    });
    queues.push(queue);
    return queue;
  };
  return {
    dir,
    logs,
    calls,
    markers,
    received,
    gates,
    failures,
    jobs,
    settings,
    create,
    disconnect: () => {
      phoneConnected = false;
    },
    close: () => {
      queues.forEach((q) => q.stop());
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('waiting Code positions follow admission and compact on start, cancel and steering', async () => {
  const f = fixture(), gate = deferred();
  const a = request(), b = request(a.id), c = request(b.id), d = request(c.id);
  const positions = (turn: CodeRequest) => f.logs.read(turn.id).frames.filter(frame => frame.type === 'queue_state');
  try {
    const q = f.create(async () => {});
    f.gates.set(a.id, gate);
    for (const turn of [a, b, c, d]) q.enqueue(turn);
    assert.deepEqual([a, b, c, d].map(turn => positions(turn)[0]?.queuePosition), [0, 1, 2, 3]);
    await until(() => f.calls.length === 1);
    assert.equal(positions(a).at(-1)?.queuePosition, undefined);
    assert.deepEqual([b, c, d].map(turn => positions(turn).at(-1)?.queuePosition), [0, 1, 2]);
    await q.control(c.id, 'cancel');
    assert.equal(positions(d).at(-1)?.queuePosition, 1);
    await q.control(b.id, 'steer', a.id);
    assert.equal(positions(d).at(-1)?.queuePosition, 0);
    assert.deepEqual(f.received.filter(frame => frame.requestId === d.id).at(-1), positions(d).at(-1));
    gate.resolve();
    await until(() => f.logs.read(d.id).terminated);
  } finally { gate.resolve(); f.close(); }
});

test('acknowledged messages run in order with the latest session after the phone disconnects', async () => {
  const f = fixture();
  try {
    const q = f.create();
    const a = request(),
      b = request(a.id),
      c = request(b.id);
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    q.enqueue(c);
    assert.equal(
      new Set(f.received.filter((e) => e.state === 'queued').map((e) => e.requestId)).size,
      3,
      'receipt precedes execution',
    );
    await until(() => f.calls.length === 1);
    f.disconnect();
    gate.resolve();
    await until(() => f.logs.read(c.id).terminated);
    assert.deepEqual(
      f.calls.map((r) => r.id),
      [a.id, b.id, c.id],
    );
    assert.equal(f.calls[1]?.resume, `session-${a.id}`);
    assert.equal(f.calls[2]?.resume, `session-${b.id}`);
    assert.equal(
      f.received.filter((e) => e.state === 'running').length,
      1,
      'no phone callback drove later turns',
    );
  } finally {
    f.close();
  }
});

test('resending an accepted request replays its receipt without executing twice', async () => {
  const f = fixture();
  try {
    const q = f.create(),
      a = request();
    q.enqueue(a);
    q.enqueue(a);
    await until(() => f.logs.read(a.id).terminated);
    q.enqueue(a);
    assert.equal(f.calls.length, 1);
    q.stop();
    // Server-created continuations and parsed phone requests need not have the same key order.
    f.create().enqueue(Object.fromEntries(Object.entries(a).reverse()) as CodeRequest);
    assert.equal(f.calls.length, 1);
    assert.throws(
      () => q.enqueue({ ...a, prompt: 'different request' }),
      /already belongs/,
    );
  } finally {
    f.close();
  }
});

test('queued work survives a daemon restart without replaying the completed predecessor', async () => {
  const f = fixture();
  try {
    const q = f.create(),
      a = request(),
      b = request(a.id);
    b.files = [{ name: 'report.pdf', mediaType: 'application/pdf', dataBase64: 'cGRm' }];
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    await until(() => f.calls.length === 1);
    assert.equal(f.logs.read(b.id).frames[1]?.separateTurn, 'files');
    await assert.rejects(q.control(b.id, 'steer', a.id), /separate turn with its attachments/);
    q.stop();
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    await new Promise((r) => setTimeout(r, 10));
    f.create().wake();
    await until(() => f.logs.read(b.id).terminated);
    assert.deepEqual(
      f.calls.map((r) => r.id),
      [a.id, b.id],
    );
    assert.deepEqual(f.calls[1]?.files, b.files);
    assert.equal(f.calls[1]?.resume, `session-${a.id}`);
  } finally {
    f.close();
  }
});

test('completed queue entries stay replayable without loading their events at restart', async () => {
  const f = fixture();
  try {
    const first = request();
    const original = f.create();
    original.enqueue(first);
    await until(() => f.logs.runtime.get<{ state: string }>('queue', first.id)?.state === 'done');
    original.stop();
    const read = f.logs.read.bind(f.logs);
    const saved = read(first.id).frames;
    let completedReads = 0;
    f.logs.read = (...args) => {
      if (args[0] === first.id) completedReads++;
      return read(...args);
    };
    const restored = f.create();
    assert.equal(completedReads, 0);
    assert.equal(restored.owns(first.id), false);
    f.received.length = 0;
    restored.enqueue(first);
    assert.deepEqual(f.received, saved);
    assert.throws(() => restored.enqueue({ ...first, prompt: 'Conflicting request' }), /another message/);
    const next = request(first.id);
    restored.enqueue(next);
    await until(() => f.logs.runtime.get<{ state: string }>('queue', next.id)?.state === 'done');
    assert.deepEqual(f.calls.map(turn => turn.id), [first.id, next.id]);
    assert.equal(f.calls[1]?.resume, `session-${first.id}`);
  } finally { f.close(); }
});

test('an interrupted execution holds dependent messages while a new instruction can run', async () => {
  const f = fixture();
  const gate = deferred();
  try {
    const q = f.create(),
      a = request(),
      b = request(a.id);
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    await until(() => f.calls.length === 1);
    q.stop();
    const restarted = f.create();
    restarted.wake();
    await until(() => !!f.logs.read(b.id).frames.at(-1)?.blockedBy);
    assert.equal(f.logs.read(b.id).terminated, false);
    assert.equal(f.calls.length, 1);
    assert.equal(f.logs.read(a.id).frames.at(-1)?.code, 'interrupted_unknown');
    assert.match(
      String(f.logs.read(a.id).frames.at(-1)?.message),
      /not run again/,
    );
    assert.match(
      String(f.logs.read(b.id).frames.at(-1)?.message),
      /Held for review/,
    );
    const independent = { ...request(), workerId: uuidv7() };
    const deliberate = request();
    restarted.enqueue(independent);
    restarted.enqueue(deliberate);
    await until(() => f.logs.read(deliberate.id).terminated && f.logs.read(independent.id).terminated);
    assert.equal(f.calls.some((call) => call.id === b.id), false);
    await assert.rejects(restarted.control(b.id, 'steer'), /Review/);
    restarted.stop();
    const twiceRestarted = f.create();
    twiceRestarted.confirm(b.id);
    assert.equal(f.logs.read(b.id).frames.at(-1)?.blockedBy, a.id);
    await twiceRestarted.control(b.id, 'cancel');
    assert.equal(f.logs.read(b.id).frames.at(-1)?.type, 'cancelled');
    // Let the simulated old process exit before deleting the fixture directory.
    gate.resolve();
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    f.close();
  }
});

test('removing a queued message preserves continuity for the next message', async () => {
  const f = fixture();
  try {
    const q = f.create(),
      a = request(),
      b = request(a.id),
      c = request(b.id);
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    q.enqueue(c);
    await until(() => f.calls.length === 1);
    await q.control(b.id, 'cancel');
    await q.control(b.id, 'cancel');
    gate.resolve();
    await until(() => f.logs.read(c.id).terminated);
    assert.deepEqual(
      f.calls.map((r) => r.id),
      [a.id, c.id],
    );
    assert.equal(f.calls[1]?.resume, `session-${a.id}`);
    assert.equal(f.logs.read(b.id).frames.at(-1)?.queueAction, 'cancel');
  } finally {
    f.close();
  }
});

test('only a turn that has not started can be cancelled without a client', async () => {
  const f = fixture();
  try {
    const q = f.create(),
      a = request(),
      b = request(a.id);
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    await until(() => f.calls.length === 1);
    assert.equal(await q.cancelUnstarted(a.id), false, 'a running turn is left alone');
    assert.equal(await q.cancelUnstarted(b.id), true);
    assert.equal(await q.cancelUnstarted(b.id), false);
    assert.equal(await q.cancelUnstarted(uuidv7()), false);
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    assert.deepEqual(f.calls.map((r) => r.id), [a.id]);
    assert.equal(f.logs.read(b.id).frames.at(-1)?.queueAction, 'cancel');
  } finally {
    f.close();
  }
});

test('a queued human instruction keeps its own turn after an automatic reply', async () => {
  const f = fixture();
  try {
    const q = f.create(async () => assert.fail('must not join the linked reply'));
    const reply = { ...request(), senderKind: 'agent' as const, agentContinuationOf: uuidv7() };
    const human = request(reply.id);
    const gate = deferred();
    f.gates.set(reply.id, gate);
    q.enqueue(reply);
    q.enqueue(human);
    await until(() => f.calls.length === 1);
    assert.equal(f.logs.read(reply.id).frames.find(frame => frame.type === 'queue_state' && frame.state === 'running')?.steeringBlocked,
      'linked-reply');
    await assert.rejects(q.control(human.id, 'steer', reply.id), { reason: 'linked-reply', message: /stay queued/ });
    await assert.rejects(q.control(human.id, 'steer', uuidv7()), { reason: 'turn-changed' });
    assert.equal(q.draft(human.id).text, human.prompt);
    gate.resolve();
    await until(() => f.logs.read(human.id).terminated);
    assert.deepEqual(f.calls.map(turn => [turn.id, turn.senderKind]), [[reply.id, 'agent'], [human.id, 'human']]);
    assert.equal(f.logs.read(human.id).frames.find(frame => frame.type === 'queue_state' && frame.state === 'running')?.steeringBlocked,
      undefined, 'normal turns do not inherit the linked reply restriction');
  } finally { f.close(); }
});

test('an authenticated queue action cannot promote an automatic message into a linked reply', async () => {
  const f = fixture(), gate = deferred();
  try {
    const q = f.create(undefined, async () => assert.fail('Only a human message can join'));
    const reply = { ...request(), senderKind: 'agent' as const, agentContinuationOf: uuidv7() };
    const agent = { ...request(reply.id), senderKind: 'agent' as const };
    const marked = request(reply.id);
    const untrusted = request(reply.id);
    f.logs.runtime.set('queue-markers', marked.id, true);
    f.gates.set(reply.id, gate);
    for (const item of [reply, agent, marked, untrusted]) q.enqueue(item);
    await until(() => f.calls.length === 1);
    await assert.rejects(q.control(agent.id, 'steer', reply.id, true), { reason: 'linked-reply' });
    await assert.rejects(q.control(marked.id, 'steer', reply.id, true), { reason: 'linked-reply' });
    await assert.rejects(q.control(untrusted.id, 'steer', reply.id), { reason: 'linked-reply' });
    for (const item of [agent, marked, untrusted]) assert.equal(await q.cancelUnstarted(item.id), true);
    gate.resolve();
    await until(() => f.logs.read(reply.id).terminated);
  } finally { gate.resolve(); f.close(); }
});

test('steering owns the queued message even when the active turn finishes before acknowledgement', async () => {
  const f = fixture();
  try {
    const ack = deferred();
    let steeringCalls = 0;
    const images = [{ mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }];
    const q = f.create(async (id, prompt, attached) => {
      assert.equal(id, a.id);
      assert.equal(prompt, b.prompt);
      assert.deepEqual(attached, images);
      steeringCalls++;
      await ack.promise;
    });
    const a = request(),
      b = request(a.id),
      c = request(b.id);
    b.images = images;
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    q.enqueue(c);
    await until(() => f.calls.length === 1);
    const steering = q.control(b.id, 'steer', a.id);
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      f.calls.length,
      1,
      'neither B nor C starts during the correction',
    );
    ack.resolve();
    await steering;
    await q.control(b.id, 'steer', a.id);
    await until(() => f.logs.read(c.id).terminated);
    assert.deepEqual(
      f.calls.map((r) => r.id),
      [a.id, c.id],
    );
    assert.equal(steeringCalls, 1);
    assert.equal(f.logs.read(b.id).frames.at(-1)?.queueAction, 'steer');
  } finally {
    f.close();
  }
});

test('rejected image steering leaves the message and images queued in their original position', async () => {
  const f = fixture();
  try {
    const q = f.create(async () => {
      throw new Error('turn ended');
    });
    const a = request(),
      b = request(a.id);
    b.images = [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    await until(() => f.calls.length === 1);
    await assert.rejects(q.control(b.id, 'steer', a.id), /turn ended/);
    assert.deepEqual(q.draft(b.id).images, b.images);
    gate.resolve();
    await until(() => f.logs.read(b.id).terminated);
    assert.deepEqual(
      f.calls.map((r) => r.id),
      [a.id, b.id],
    );
  } finally {
    f.close();
  }
});

test('a new conversation cannot overtake an older queued turn in the same workspace', async () => {
  const f = fixture();
  try {
    const q = f.create(),
      a = request(),
      b = request(a.id),
      fresh = request();
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    q.enqueue(fresh);
    await until(() => f.calls.length === 1);
    gate.resolve();
    await until(() => f.logs.read(fresh.id).terminated);
    assert.deepEqual(
      f.calls.map((r) => r.id),
      [a.id, b.id, fresh.id],
    );
    assert.equal(f.calls[2]?.resume, undefined);
    assert.throws(
      () => q.enqueue({ ...request(a.id), repoId: 'another-repo' }),
      /does not belong/,
    );
  } finally {
    f.close();
  }
});

test('restart preserves an uncertain outcome saved just before its terminal event', () => {
  const f = fixture();
  try {
    const req = request();
    const failure = { code: 'interrupted_unknown', message: 'Review its work before continuing.' };
    f.logs.runtime.accept(req, { request: req, state: 'failed', failure });
    f.create();
    assert.equal(f.calls.length, 0);
    assert.equal(f.logs.read(req.id).frames.at(-1)?.code, failure.code);
    assert.equal(f.logs.read(req.id).frames.at(-1)?.message, failure.message);
  } finally { f.close(); }
});


test('update drain finishes the running turn and resumes saved follow-ups after restart', async () => {
  const admission = new WorkAdmission();
  admission.resume();
  const f = fixture(admission);
  try {
    const queue = f.create(), a = request(), b = request(a.id);
    b.fastMode = { provider: 'codex', model: 'fixture' };
    const finish = deferred();
    f.gates.set(a.id, finish);
    queue.enqueue(a);
    queue.enqueue(b);
    await until(() => f.calls.length === 1);
    let drained = false;
    const pause = admission.pause().then(() => { drained = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(drained, false);
    finish.resolve();
    await pause;
    assert.equal(f.logs.read(a.id).terminated, true);
    assert.equal(f.logs.read(b.id).terminated, false);
    assert.equal(f.calls.length, 1);
    queue.stop();
    const restarted = f.create();
    restarted.wake();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(f.calls.length, 1);
    admission.resume();
    await until(() => f.logs.read(b.id).terminated);
    assert.deepEqual(f.calls.map((call) => call.id), [a.id, b.id]);
    assert.deepEqual(f.calls[1]?.fastMode, b.fastMode);
    assert.equal(f.calls[1]?.resume, `session-${a.id}`);
  } finally { f.close(); }
});

test('a queued lane callback rechecks admission before marking a turn running', async () => {
  const admission = new WorkAdmission();
  admission.resume();
  const lanes = new LaneQueue(), occupied = deferred();
  const lane = lanes.run('room:code:repo', () => occupied.promise);
  const f = fixture(admission, lanes);
  try {
    const queue = f.create(), a = request();
    queue.enqueue(a);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await admission.pause();
    occupied.resolve();
    await lane;
    await lanes.drain();
    assert.equal(f.calls.length, 0);
    assert.equal(f.logs.read(a.id).terminated, false);
    assert.equal(f.received.some((frame) => frame.state === 'running'), false);
    admission.resume();
    await until(() => f.logs.read(a.id).terminated);
    assert.equal(f.calls.length, 1);
  } finally { occupied.resolve(); f.close(); }
});

test('preparing a queued draft preserves its images and leaves execution untouched', async () => {
  const f = fixture();
  const gate = deferred();
  try {
    const q = f.create(), a = request(), b = request(a.id);
    b.images = [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    f.gates.set(a.id, gate);
    q.enqueue(a); q.enqueue(b);
    await until(() => f.calls.length === 1);
    assert.deepEqual(q.draft(b.id), { text: b.prompt, images: b.images });
    const c = { ...request(a.id), images: b.images, imageOnly: true };
    q.enqueue(c);
    assert.deepEqual(q.draft(c.id), { text: '', images: b.images });
    await q.control(c.id, 'cancel');
    assert.equal(f.logs.read(b.id).terminated, false);
    assert.throws(() => q.draft(a.id), /already started/);
    await q.control(b.id, 'cancel');
    assert.throws(() => q.draft(b.id), /left the queue/);
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    assert.equal(f.calls.length, 1);
  } finally { gate.resolve(); f.close(); }
});

test('document drafts require explicit client support and keep their original bytes', async () => {
  const f = fixture();
  const gate = deferred();
  try {
    const q = f.create(), a = request(), b = request(a.id);
    b.files = [{ name: 'note.txt', mediaType: 'text/plain', dataBase64: 'aGVsbG8=' }];
    f.gates.set(a.id, gate);
    q.enqueue(a); q.enqueue(b);
    await until(() => f.calls.length === 1);
    assert.throws(() => q.draft(b.id), /mobile/);
    assert.deepEqual(q.draft(b.id, true).files, b.files);
    assert.equal(q.pendingAfter(a.id), 1);
    assert.equal(q.pendingAfter(b.id), 0);
    assert.equal(q.pendingAfter(uuidv7()), undefined);
    assert.equal(f.logs.read(b.id).terminated, false);
    await q.control(b.id, 'cancel');
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
  } finally { gate.resolve(); f.close(); }
});

test('uploaded file references survive restart and cannot be stripped by text-only queue controls', async () => {
  const f = fixture(), gate = deferred();
  try {
    const q = f.create(), a = request(), b = { ...request(), uploadedFiles: [uuidv7()] };
    b.afterRequestId = a.id;
    f.gates.set(a.id, gate);
    q.enqueue(a); q.enqueue(b);
    await until(() => f.calls.length === 1);
    assert.throws(() => q.draft(b.id), /mobile/);
    await assert.rejects(q.control(b.id, 'steer', a.id), /separate turn with its attachments/);
    q.stop(); gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    f.create().wake();
    await until(() => f.logs.read(b.id).terminated);
    assert.deepEqual(f.calls.find(call => call.id === b.id)?.uploadedFiles, b.uploadedFiles);
  } finally { gate.resolve(); f.close(); }
});

test('a replay with a durable receipt but no queue entry never executes again', () => {
  const f = fixture();
  try {
    const req = request();
    f.logs.runtime.accept(req);
    f.logs.append(req.id, { requestId: req.id, type: 'done', text: 'Already finished' });
    const q = f.create(); q.enqueue(req);
    assert.equal(f.calls.length, 0);
    assert.ok(f.received.some(frame => frame.requestId === req.id && frame.type === 'accepted'));
    assert.ok(f.received.some(frame => frame.requestId === req.id && frame.type === 'done'));
    assert.throws(() => q.enqueue({ ...req, prompt: 'Different work' }), /different input/);
  } finally { f.close(); }
});

test('queued replies retain their references and cannot become plain-text steering or drafts', async () => {
  const f = fixture(), gate = deferred();
  try {
    const q = f.create(async () => { assert.fail('Must not steer an unresolved reply'); }), a = request(), b = request(a.id);
    b.replyTo = { version: 1, conversationId: 'saved', messageId: a.id, kind: 'prompt', revision: 'a'.repeat(64) };
    f.gates.set(a.id, gate); q.enqueue(a); q.enqueue(b);
    await until(() => f.calls.length === 1);
    assert.equal(f.logs.read(b.id).frames[1]?.separateTurn, 'reply');
    assert.throws(() => q.draft(b.id, true), /reference/);
    await assert.rejects(q.control(b.id, 'steer', a.id), /separate turn/);
    gate.resolve(); await until(() => f.calls.length === 2);
    assert.deepEqual(f.calls[1]!.replyTo, b.replyTo);
  } finally { gate.resolve(); f.close(); }
});

test('pause holds this lane after the active turn, including new arrivals, until resumed', async () => {
  const f = fixture();
  try {
    const q = f.create();
    const a = request(), b = request(a.id), c = request(b.id);
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    q.enqueue(b);
    await until(() => f.calls.length === 1);
    await q.control(b.id, 'pause');
    await q.control(b.id, 'pause'); // Retried controls set state, never toggle it.
    q.enqueue(c);
    assert.equal(f.logs.read(c.id).frames.at(-1)?.paused, true);
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    const other = { ...request(), workerId: uuidv7() };
    q.enqueue(other);
    await until(() => f.logs.read(other.id).terminated);
    assert.deepEqual(f.calls.map(r => r.id), [a.id, other.id]);
    assert.equal(f.logs.read(b.id).terminated, false);
    await q.control(b.id, 'resume');
    await until(() => f.logs.read(c.id).terminated);
    assert.deepEqual(f.calls.map(r => r.id), [a.id, other.id, b.id, c.id]);
    assert.equal(f.calls.at(-1)?.resume, `session-${b.id}`);
  } finally { f.close(); }
});

for (const rejectFirst of [false, true]) test(`manual steering leaves automatic processing paused (rejected first: ${rejectFirst})`, async () => {
  const f = fixture();
  const gate = deferred();
  try {
    const a = request(), b = request(a.id), c = request(b.id), d = request(c.id);
    c.prompt = 'Send only this correction';
    let attempts = 0;
    const q = f.create(async (id, prompt) => {
      assert.equal(id, a.id);
      assert.equal(prompt, c.prompt);
      if (++attempts === 1 && rejectFirst) throw new Error('Not accepted');
    });
    f.gates.set(a.id, gate);
    q.enqueue(a); q.enqueue(b); q.enqueue(c); q.enqueue(d);
    await until(() => f.calls.length === 1);
    await q.control(b.id, 'pause');
    if (rejectFirst) {
      await assert.rejects(q.control(c.id, 'steer', a.id), /Not accepted/);
      assert.equal(q.draft(c.id).text, c.prompt, 'a rejected send keeps the original message queued');
      assert.equal(f.logs.read(c.id).terminated, false);
    }
    await q.control(c.id, 'steer', a.id);
    await q.control(c.id, 'steer', a.id);
    assert.equal(attempts, rejectFirst ? 2 : 1, 'a repeated receipt does not resend the message');
    assert.equal(f.logs.read(c.id).frames.at(-1)?.queueAction, 'steer');
    q.confirm(b.id); q.confirm(d.id);
    assert.equal(f.logs.read(b.id).frames.at(-1)?.paused, true);
    assert.equal(f.logs.read(d.id).frames.at(-1)?.paused, true);
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.calls.map(request => request.id), [a.id], 'the rest stays paused after the current turn ends');
    await q.control(b.id, 'resume');
    await until(() => f.logs.read(d.id).terminated);
    assert.deepEqual(f.calls.map(request => request.id), [a.id, b.id, d.id]);
    assert.equal(f.calls.at(-1)?.resume, `session-${b.id}`, 'continuity skips only the manually sent message');
  } finally { gate.resolve(); f.close(); }
});

test('pause survives queue reconstruction and wins against already scheduled work', async () => {
  const lanes = new LaneQueue();
  const gate = deferred();
  const occupied = lanes.run('room:code:repo', () => gate.promise);
  const f = fixture(undefined, lanes);
  try {
    const q = f.create();
    const a = request();
    q.enqueue(a);
    await new Promise(resolve => setImmediate(resolve));
    await q.control(a.id, 'pause');
    gate.resolve();
    await occupied;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 0, 'scheduled lane callback checks pause before execution');
    q.stop();
    const restored = f.create();
    restored.wake();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 0);
    assert.equal(f.logs.read(a.id).frames.at(-1)?.paused, true);
    await restored.control(a.id, 'resume');
    await until(() => f.logs.read(a.id).terminated);
    assert.equal(f.calls.length, 1);
  } finally { gate.resolve(); f.close(); }
});

test('resuming a manual pause does not release an interruption review hold', async () => {
  const f = fixture();
  try {
    const q = f.create();
    const a = request(), b = request(a.id);
    // Durable interrupted predecessor, as recovered after an uncertain exit.
    f.logs.runtime.accept(a, { request: a, state: 'running' });
    q.stop();
    const restored = f.create();
    restored.enqueue(b);
    await new Promise(resolve => setImmediate(resolve));
    await restored.control(b.id, 'pause');
    await assert.rejects(restored.control(b.id, 'steer', a.id), /Review/);
    await restored.control(b.id, 'resume');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 0);
    const receipt = f.logs.read(b.id).frames.at(-1);
    assert.equal(receipt?.blockedBy, a.id);
    assert.equal(receipt?.paused, false);
  } finally { f.close(); }
});

test('a message queued behind a failed turn says why that turn failed', async () => {
  const f = fixture();
  try {
    const q = f.create(), a = request(), b = request(a.id);
    f.failures.set(a.id, 'Claude is rate limited until 6pm.');
    q.enqueue(a); q.enqueue(b);
    await until(() => f.logs.read(b.id).terminated);
    assert.deepEqual(f.calls.map((r) => r.id), [a.id]);
    const error = f.logs.read(b.id).frames.at(-1)!;
    assert.equal(error.type, 'error');
    assert.equal(error.code, 'previous_failed');
    assert.equal(
      error.message,
      'The previous message failed: Claude is rate limited until 6pm. This message was not sent. Send it again to retry.',
    );
  } finally { f.close(); }
});

test('a chain of queued messages repeats the original reason instead of nesting it', async () => {
  const f = fixture();
  try {
    const q = f.create(), a = request(), b = request(a.id), c = request(b.id);
    f.failures.set(a.id, 'The repository folder is missing.');
    q.enqueue(a); q.enqueue(b); q.enqueue(c);
    await until(() => f.logs.read(c.id).terminated);
    const first = f.logs.read(b.id).frames.at(-1)!, last = f.logs.read(c.id).frames.at(-1)!;
    assert.match(String(first.message), /failed: The repository folder is missing\. This message was not sent/);
    assert.equal(last.message, first.message);
    assert.equal(last.code, 'previous_failed');
  } finally { f.close(); }
});

test('a message queued behind a stopped turn says it was stopped', async () => {
  const f = fixture(), gate = deferred();
  try {
    const q = f.create(), a = request(), b = request(a.id);
    f.gates.set(a.id, gate);
    q.enqueue(a); q.enqueue(b);
    await until(() => f.calls.length === 1);
    f.logs.append(a.id, { requestId: a.id, type: 'cancelled' });
    gate.resolve();
    await until(() => f.logs.read(b.id).terminated);
    const error = f.logs.read(b.id).frames.at(-1)!;
    assert.equal(error.type, 'error');
    assert.equal(error.message, 'The previous message was stopped. This message was not sent. Send it again to retry.');
  } finally { gate.resolve(); f.close(); }
});

test('two queued messages start a batch that lasts until the queue empties', async () => {
  const f = fixture();
  try {
    const q = f.create();
    const a = request(), b = request(a.id), c = request(b.id);
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    await until(() => f.calls.length === 1);
    q.enqueue(b);
    assert.deepEqual(q.batchFor(a.id), { on: false, mode: 'auto' }, 'one queued message is not a batch');
    q.enqueue(c);
    assert.deepEqual(q.batchFor(a.id), { on: true, mode: 'auto' });
    assert.deepEqual(f.logs.read(b.id).frames.at(-1)?.batch, { on: true, mode: 'auto' }, 'queued receipts show the batch');
    const last = deferred();
    f.gates.set(c.id, last);
    gate.resolve();
    await until(() => f.calls.length === 3);
    assert.deepEqual(q.batchFor(c.id), { on: true, mode: 'auto' }, 'the last message still runs inside the batch');
    last.resolve();
    await until(() => f.logs.read(c.id).terminated);
    await until(() => !f.logs.runtime.get('queue-batch', 'room:code:repo'));
    await until(() => f.markers.length === 1);
    const marker = f.markers[0]!;
    assert.equal(marker.resume, `session-${c.id}`, 'the marker continues the same conversation');
    assert.equal(f.logs.runtime.get('queue-markers', marker.id), true);
    await until(() => f.logs.read(marker.id).terminated);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.markers.length, 1, 'the marker does not signal itself');
    const d = request(marker.id);
    q.enqueue(d);
    await until(() => f.logs.read(d.id).terminated);
    assert.deepEqual(f.logs.read(d.id).frames.find(frame => frame.state === 'running')?.batch, { on: false, mode: 'auto' }, 'a lone message after the batch runs unbatched');
  } finally { f.close(); }
});

test('the owner can switch a batch on or off until the queue empties, and an agent can ask for one', async () => {
  const f = fixture();
  try {
    const q = f.create();
    const a = request(), b = request(a.id), c = request(b.id);
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a); q.enqueue(b); q.enqueue(c);
    await until(() => f.calls.length === 1);
    await q.control(b.id, 'batch-off');
    assert.deepEqual(q.batchFor(a.id), { on: false, mode: 'off' });
    assert.deepEqual(f.logs.read(c.id).frames.at(-1)?.batch, { on: false, mode: 'off' });
    await q.control(b.id, 'batch-on');
    assert.deepEqual(q.batchFor(a.id), { on: true, mode: 'on' });
    await q.control(b.id, 'batch-auto');
    assert.deepEqual(q.batchFor(a.id), { on: true, mode: 'auto' }, 'two queued messages keep it on by itself');
    gate.resolve();
    await until(() => f.logs.read(c.id).terminated);
    await until(() => !f.logs.runtime.get('queue-batch', 'room:code:repo'));

    const hold = deferred();
    const e = request(c.id), g = request(e.id);
    f.gates.set(e.id, hold);
    q.enqueue(e);
    await until(() => f.calls.at(-1)?.id === e.id);
    q.enqueue(g);
    assert.equal(q.batchFor(e.id)?.on, false);
    q.requestBatch(g.id);
    assert.deepEqual(q.batchFor(e.id), { on: true, mode: 'auto' }, 'an agent can start a batch for one queued message');
    hold.resolve();
    await until(() => f.logs.read(g.id).terminated);
    await until(() => !f.logs.runtime.get('queue-batch', 'room:code:repo'));
  } finally { f.close(); }
});

test('no queue-empty marker without a batch, or after a batch whose last turn failed', async () => {
  const f = fixture();
  try {
    const q = f.create();
    const a = request(), b = request(a.id);
    const gate = deferred();
    f.gates.set(a.id, gate);
    q.enqueue(a);
    await until(() => f.calls.length === 1);
    q.enqueue(b);
    gate.resolve();
    await until(() => f.logs.read(b.id).terminated);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(f.markers.length, 0, 'one queued message is not a batch');

    const c = request(b.id), d = request(c.id), e = request(d.id);
    const hold = deferred();
    f.gates.set(c.id, hold);
    f.failures.set(e.id, 'Provider unavailable');
    q.enqueue(c); q.enqueue(d); q.enqueue(e);
    hold.resolve();
    await until(() => f.logs.read(e.id).terminated);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(f.markers.length, 0, 'a failed last turn needs review, not a push');
    assert.equal(f.logs.runtime.get('queue-batch', 'room:code:repo'), undefined);
  } finally { f.close(); }
});

test('removing the last queued message still sends the marker after the last finished turn', async () => {
  const f = fixture();
  try {
    const q = f.create();
    const a = request(), b = request(a.id), c = request(b.id);
    const gate = deferred(), second = deferred();
    f.gates.set(a.id, gate); f.gates.set(b.id, second);
    q.enqueue(a); q.enqueue(b); q.enqueue(c);
    gate.resolve();
    await until(() => f.calls.at(-1)?.id === b.id);
    await q.control(c.id, 'pause');
    second.resolve();
    await until(() => f.logs.read(b.id).terminated);
    await q.control(c.id, 'cancel');
    await q.control(c.id, 'resume').catch(() => {});
    const waiting = [...f.logs.runtime.list<{ request: CodeRequest; state: string }>('queue')].find(entry => entry.request.prompt === QUEUE_EMPTY_MARKER);
    assert.ok(waiting, 'the marker is queued once the last message is removed');
    await q.control(waiting.request.id, 'resume');
    await until(() => f.markers.length === 1);
    assert.equal(f.markers[0]!.resume, `session-${b.id}`);
  } finally { f.close(); }
});

test('a scheduled task can be cancelled while queued and keeps its saved assignment', async () => {
  const f = fixture(), gate = deferred();
  try {
    const queue = f.create(), running = request();
    const scheduled = { ...request(), senderKind: 'agent' as const, scheduledTaskId: uuidv7() };
    f.gates.set(running.id, gate);
    queue.enqueue(running);
    queue.enqueue(scheduled);
    assert.equal(f.logs.read(scheduled.id).frames[1]?.separateTurn, 'scheduled-task');
    queue.confirm(scheduled.id);
    assert.equal(f.logs.read(scheduled.id).frames.at(-1)?.separateTurn, 'scheduled-task');
    await until(() => f.calls.length === 1);
    assert.throws(() => queue.draft(scheduled.id), /saved assignment/);
    await assert.rejects(queue.control(scheduled.id, 'steer', running.id), /separate turn/);
    assert.equal(await queue.cancelUnstarted(scheduled.id), true);
    gate.resolve();
    await until(() => f.logs.read(running.id).terminated);
    assert.equal(f.calls.length, 1);
  } finally { gate.resolve(); f.close(); }
});

test('queued videos keep their turn and cannot be withdrawn as a computer draft', async () => {
  const f = fixture(new WorkAdmission());
  try {
    const queue = f.create();
    const video = { ...request(), videos: [uuidv7()] };
    queue.enqueue(video);
    assert.equal(f.logs.read(video.id).frames[1]?.separateTurn, 'video');
    assert.throws(() => queue.draft(video.id, true, true), /video attachment/);
    await assert.rejects(queue.control(video.id, 'steer'), /separate turn with its attachments/);
  } finally { f.close(); }
});

test('restarting with a changed origin or a new lock keeps the saved prompt out of the provider', async t => {
  for (let origin of ['github.com/work/app', undefined]) {
    const admission = new WorkAdmission();
    const f = fixture(admission, undefined, () => origin);
    t.after(f.close);
    const q = f.create();
    const turn = request();
    q.enqueue(turn);
    q.stop();
    origin = 'github.com/other/app';
    const restarted = f.create();
    assert.throws(() => restarted.waitingIn({ repoId: turn.repoId }), /Git origin/);
    admission.resume();
    await until(() => f.logs.read(turn.id).terminated);
    assert.match(String(f.logs.read(turn.id).frames.at(-1)?.message), /Git origin/);
    assert.equal((f.logs.runtime.command(turn.id) as CodeRequest).prompt, turn.prompt);
    assert.equal(restarted.draft(turn.id).text, turn.prompt);
    assert.equal(await restarted.cancelUnstarted(turn.id), false);
    assert.equal(f.calls.length, 0);
  }
});

test('enabling routing during an unbound turn reports pending work without exposing or adopting its image draft', async () => {
  let origin: string | undefined;
  const f = fixture(undefined, undefined, () => origin);
  const gate = deferred();
  const workerId = uuidv7();
  const active = { ...request(), workerId };
  const next = { ...request(), workerId, uploadedImages: [uuidv7()], prompt: 'Private change' };
  const images = [{ mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }];
  try {
    f.gates.set(active.id, gate);
    const q = f.create(async () => assert.fail('must not steer'));
    q.enqueue(active);
    await until(() => f.calls.length === 1);
    origin = 'github.com/work/app';
    q.enqueue(next, images);
    const scope = { repoId: next.repoId, workerId };
    const view = q.waitingIn(scope);
    assert.equal(view.withheldCount, 1);
    assert.deepEqual(view.requests, []);
    assert.equal(f.logs.runtime.get<{ origin?: string }>('queue', active.id)?.origin, undefined);
    await assert.rejects(q.control(next.id, 'steer', active.id), /Git origin/);
    await assert.rejects(q.control(next.id, 'steer', workerId), /Git origin/);
    assert.deepEqual(q.draft(next.id), { text: next.prompt, images });
    origin = 'github.com/other/app';
    assert.throws(() => q.waitingIn(scope), /Git origin/);
    origin = 'github.com/work/app';
    gate.resolve();
    await until(() => f.logs.read(next.id).terminated);
    assert.deepEqual(f.calls.map(call => call.id), [active.id, next.id]);
    assert.deepEqual(f.logs.runtime.images(next), images);
  } finally { gate.resolve(); f.close(); }
});

test('a linked worktree keeps its verified queue binding when routing starts mid-turn', async () => {
  const workerId = uuidv7();
  const active = { ...request(), workerId, provider: 'codex' as const };
  const next = { ...active, id: uuidv7(), afterRequestId: active.id, uploadedImages: [uuidv7()] };
  const images = [{ mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }];
  const gate = deferred();
  const f = fixture(undefined, undefined, (req, phase) => codeOrigin(req, phase));
  const root = join(f.dir, 'checkout'), tree = join(f.dir, 'worker');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: f.dir, stdio: 'pipe' });
  const accounts = new ProviderAccountStore(join(f.dir, 'accounts'));
  const policy = new RepositoryPolicy(accounts);
  const repos = () => [{ id: active.repoId, path: root }];
  const workspaces = new WorkspaceRegistry(f.logs.runtime, repos);
  const codeOrigin = createCodeOrigin({ accounts, policy, repos, workspaces, runtime: f.logs.runtime, defaultProvider: () => 'codex' });
  try {
    git('init', root);
    git('-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--no-gpg-sign', '--allow-empty', '-m', 'init');
    git('-C', root, 'config', 'extensions.worktreeConfig', 'true');
    git('-C', root, 'worktree', 'add', '--detach', tree);
    f.logs.runtime.set('workers', workerId, { repoId: active.repoId, workerId, path: tree, state: 'ready', conversationId: 'worker' });
    const sent: unknown[] = [];
    const q = f.create(async (id, prompt, attachments) => { sent.push({ id, prompt, attachments }); });
    const local = { ...active, id: uuidv7() };
    q.enqueue(local);
    await until(() => f.logs.read(local.id).terminated);
    assert.equal(f.calls[0]?.id, local.id, 'a remote is optional while unlocked');

    const remote = 'git@github.com:Example/app.git';
    const setOrigin = (path: string, url: string) => git('-C', path, 'config', '--worktree', 'remote.origin.url', url);
    setOrigin(root, remote);
    setOrigin(tree, remote);
    f.gates.set(active.id, gate);
    q.enqueue(active);
    await until(() => f.calls.length === 2);
    assert.equal(f.logs.runtime.get<{ origin?: string }>('queue', active.id)?.origin, 'github.com/example/app');
    const work = accounts.add('codex', 'Work');
    const rule = { scope: 'organization', provider: 'codex', accountId: work.id, target: 'github.com/work', exclusive: true } as const;
    accounts.route(accounts.view().revision, { ...accounts.view().routing, rules: [rule] },
      new Map([[work.id, { key: 'test', label: 'Test', workspaceId: 'test-work' }]]));
    const run = { requestId: active.id, cwd: tree, provider: 'codex', accountId: 'current' };
    f.logs.runtime.set('provider-runs', active.id, run);
    q.enqueue(next, images);
    const scope = { repoId: active.repoId, workerId };
    assert.equal(q.waitingIn(scope).requests[0]?.request.id, next.id);
    setOrigin(tree, 'git@github.com:Example/other.git');
    assert.throws(() => q.waitingIn(scope), /Git origin/);
    await assert.rejects(q.control(next.id, 'steer', active.id), /Git origin/);
    setOrigin(tree, remote);
    f.logs.runtime.set('provider-runs', active.id, { ...run, accountId: work.id });
    assert.throws(() => q.waitingIn(scope), /only run/);
    await assert.rejects(q.control(next.id, 'steer', active.id), /only run/);
    assert.deepEqual(sent, []);
    assert.deepEqual(q.draft(next.id), { text: next.prompt, images });
    f.logs.runtime.set('provider-runs', active.id, { ...run, cwd: root });
    assert.throws(() => q.waitingIn(scope), /different checkout/);
    await assert.rejects(q.control(next.id, 'steer', active.id), /different checkout/);
    f.logs.runtime.delete('provider-runs', active.id);
    assert.throws(() => q.waitingIn(scope), /account and checkout/);
    await assert.rejects(q.control(next.id, 'steer', active.id), /account and checkout/);
    f.logs.runtime.set('provider-runs', active.id, run);
    await q.control(next.id, 'steer', active.id);
    assert.deepEqual(sent, [{ id: active.id, prompt: next.prompt, attachments: images }]);
  } finally {
    gate.resolve();
    if (f.calls.some(call => call.id === active.id)) await until(() => f.logs.read(active.id).terminated);
    f.close();
  }
});

test('queue reads and steering distinguish the main checkout from an unnamed worktree in the same lane', async () => {
  const f = fixture(undefined, undefined, () => 'github.com/work/app');
  const gate = deferred();
  const active = { ...request(), mode: 'in-place' as const }, next = request();
  try {
    f.gates.set(active.id, gate);
    const q = f.create(async () => assert.fail('must not steer'));
    q.enqueue(active);
    await until(() => f.calls.length === 1);
    q.enqueue(next);
    assert.deepEqual(q.waitingIn({ repoId: active.repoId, mode: active.mode }).requests, []);
    await assert.rejects(q.control(next.id, 'steer', active.id), /conversation/);
    await q.control(next.id, 'cancel');
    gate.resolve();
    await until(() => f.logs.read(active.id).terminated);
  } finally { gate.resolve(); f.close(); }
});

test('a queued draft cannot be read or steered into a turn started before an origin change', async () => {
  let origin = 'github.com/work/app';
  const f = fixture(undefined, undefined, () => origin);
  const gate = deferred();
  const active = request(), next = request(active.id);
  try {
    f.gates.set(active.id, gate);
    const q = f.create(async () => assert.fail('must not steer'));
    q.enqueue(active);
    await until(() => f.calls.length === 1);
    origin = 'github.com/personal/app';
    q.enqueue(next);
    assert.throws(() => q.waitingIn({ repoId: next.repoId }), /Git origin/);
    await assert.rejects(q.control(next.id, 'steer', active.id), /Git origin/);
    assert.equal(q.draft(next.id).text, next.prompt);
    gate.resolve();
    await until(() => f.logs.read(next.id).terminated);
    assert.equal(f.calls.length, 1, 'the previous session cannot cross repositories after the active turn finishes');
    assert.equal(q.draft(next.id).text, next.prompt);
  } finally { gate.resolve(); f.close(); }
});

test('queued promotion requires the same Fast binding and leaves mismatches queued', async () => {
  const fast = { provider: 'claude', model: 'fixture' } as const;
  for (const activeFast of [fast, undefined]) {
    const f = fixture(), gate = deferred();
    try {
      const steered: string[] = [];
      const q = f.create(async id => { steered.push(id); });
      const a = { ...request(), fastMode: activeFast }, b = request(a.id);
      f.gates.set(a.id, gate);
      q.enqueue(a);
      await until(() => f.calls.length === 1);
      const mismatches = activeFast ? [undefined, { ...fast, model: 'other' }, { ...fast, provider: 'codex' as const }] : [fast];
      for (const fastMode of mismatches) {
        const item = { ...request(a.id), fastMode };
        q.enqueue(item);
        await assert.rejects(q.control(item.id, 'steer', a.id), /different Fast mode/);
        assert.ok(q.owns(item.id));
        await q.control(item.id, 'cancel');
      }
      q.enqueue({ ...b, fastMode: activeFast });
      await q.control(b.id, 'steer', a.id);
      assert.deepEqual(steered, [a.id]);
      gate.resolve();
      await until(() => f.logs.read(a.id).terminated);
    } finally { gate.resolve(); f.close(); }
  }
});

test('promotion checks the receipt of a worker started outside the queue', async () => {
  const f = fixture();
  try {
    const q = f.create(async () => assert.fail('unexpected steer'));
    const a = request();
    a.workerId = a.id;
    a.fastMode = { provider: 'codex', model: 'fixture' };
    f.logs.runtime.accept({ ...a, queue: false });
    const b = { ...request(a.id), workerId: a.id };
    q.enqueue(b);
    await assert.rejects(q.control(b.id, 'steer', a.id), /different Fast mode/);
    assert.ok(q.owns(b.id));
  } finally { f.close(); }
});

test('reorder rewires execution behind the active turn without mutating Fast retries or drafts', async () => {
  const f = fixture(), gate = deferred();
  try {
    const q = f.create(async () => assert.fail('Fast mismatch'));
    const a = request(), b = request(a.id), c = request(b.id), d = request(c.id);
    d.fastMode = { provider: 'claude', model: 'fixture' };
    d.images = [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    f.gates.set(a.id, gate);
    for (const turn of [a, b, c, d]) q.enqueue(turn);
    await until(() => f.calls.length === 1);
    await q.control(b.id, 'pause');
    q.reorder(d.id, [b.id, c.id, d.id], b.id);
    assert.equal(q.runningBeside(d.id), a.id);
    assert.deepEqual(q.waitingIn(a).requests.map(item => item.request.id), [d.id, b.id, c.id]);
    assert.deepEqual(q.draft(d.id), { text: d.prompt, images: d.images });
    assert.equal(f.logs.read(d.id).frames.at(-1)?.paused, true);
    assert.deepEqual(q.batchFor(d.id), { on: true, mode: 'auto' });
    q.enqueue(d);
    assert.throws(() => q.enqueue({ ...d, fastMode: undefined }), /another message/);
    await assert.rejects(q.control(d.id, 'steer', a.id), /different Fast/);
    await q.control(b.id, 'cancel');
    gate.resolve();
    await until(() => f.logs.read(a.id).terminated);
    assert.equal(f.calls.length, 1);
    await q.control(c.id, 'resume');
    await until(() => f.markers.length === 1);
    assert.deepEqual(f.calls.map(item => item.id), [a.id, d.id, c.id]);
    assert.deepEqual(f.calls[1]?.fastMode, d.fastMode);
    assert.deepEqual(f.calls[1]?.images, d.images);
    assert.deepEqual([...f.calls, ...f.markers].map(item => item.resume),
      [undefined, `session-${a.id}`, `session-${d.id}`, `session-${c.id}`]);
  } finally { gate.resolve(); f.close(); }
});

test('repeated moves survive restart, preserve the original session and leave other lanes alone', async () => {
  const admission = new WorkAdmission(), f = fixture(admission);
  try {
    const q = f.create(), a = request(), b = request(a.id), c = request(b.id);
    a.resume = 'original';
    const other = { ...request(), workerId: uuidv7() };
    q.enqueue(a);
    await q.control(a.id, 'batch-off');
    for (const turn of [other, b, c]) q.enqueue(turn);
    q.reorder(a.id, [a.id, b.id, c.id]);
    q.reorder(c.id, [b.id, c.id, a.id], b.id);
    q.stop();
    const restored = f.create();
    restored.enqueue(a);
    assert.deepEqual(restored.waitingIn(a).requests.map(item => item.request.id), [c.id, b.id, a.id]);
    assert.deepEqual(restored.waitingIn(other).requests.map(item => item.request.id), [other.id]);
    const key = JSON.stringify(['code', 'repo', 'worktree']);
    assert.equal(f.logs.runtime.lastCommand(key), a.id);
    assert.deepEqual(f.logs.runtime.commands(key).map(item => item.request.id), [c.id, b.id, a.id]);
    assert.deepEqual(restored.batchFor(a.id), { on: false, mode: 'off' });
    admission.resume();
    await until(() => f.logs.read(a.id).terminated && f.logs.read(other.id).terminated);
    const turns = f.calls.filter(item => !item.workerId);
    assert.deepEqual(turns.map(item => item.id), [c.id, b.id, a.id]);
    assert.deepEqual(turns.map(item => item.resume), ['original', `session-${c.id}`, `session-${b.id}`]);
    assert.equal(f.logs.runtime.latestSession(key), `session-${a.id}`);
  } finally { f.close(); }
});

test('reorder supersedes an already scheduled lane callback and rejects stale or cross-lane commands', async () => {
  const lanes = new LaneQueue(), gate = deferred();
  const occupied = lanes.run('room:code:repo', () => gate.promise);
  const f = fixture(undefined, lanes);
  try {
    const q = f.create(), a = request(), b = request(), c = { ...request(), workerId: uuidv7() };
    for (const turn of [a, b, c]) q.enqueue(turn);
    await new Promise(resolve => setImmediate(resolve));
    for (const ids of [[a.id], [b.id, a.id], [a.id, c.id], [a.id, a.id], [a.id, b.id, c.id]])
      assert.throws(() => q.reorder(a.id, ids));
    assert.throws(() => q.reorder(a.id, [a.id, b.id], c.id));
    assert.throws(() => q.reorder(a.id, [a.id, b.id], a.id));
    assert.throws(() => q.reorder(c.id, [a.id, b.id]));
    q.reorder(a.id, [a.id, b.id]);
    assert.throws(() => q.reorder(a.id, [a.id, b.id]));
    gate.resolve();
    await occupied;
    await until(() => f.logs.read(a.id).terminated);
    assert.deepEqual(f.calls.filter(item => !item.workerId).map(item => item.id), [b.id, a.id]);
  } finally { gate.resolve(); f.close(); }
});

test('a changed origin, denied account or in-flight steer leaves every queue slot untouched', async () => {
  let origin = 'github.com/example/app', denied = '';
  const gate = deferred(), steering = deferred();
  const f = fixture(undefined, undefined, turn => {
    if (turn.id === denied) throw new Error('Account mismatch');
    return origin;
  });
  try {
    const q = f.create(() => steering.promise), a = request(), b = request(a.id), c = request(b.id);
    f.gates.set(a.id, gate);
    for (const turn of [a, b, c]) q.enqueue(turn);
    await until(() => f.calls.length === 1);
    const move = () => q.reorder(b.id, [b.id, c.id]);
    const seq = f.logs.read(c.id).maxSeq;
    assert.throws(() => q.reorder(a.id, [a.id, b.id, c.id]));
    origin = 'github.com/another/app';
    assert.throws(move, /repository changed/);
    origin = 'github.com/example/app';
    for (denied of [a.id, b.id, c.id]) assert.throws(move, /Account mismatch/);
    denied = '';
    const pending = q.control(b.id, 'steer', a.id);
    assert.throws(move);
    assert.equal(f.logs.read(c.id).maxSeq, seq);
    steering.resolve();
    await pending;
    gate.resolve();
    await until(() => f.logs.read(c.id).terminated);
  } finally { gate.resolve(); steering.resolve(); f.close(); }
});

test('interrupted dependencies block moves before and after recovery places them on hold', async () => {
  const f = fixture();
  try {
    const a = request(), b = request(a.id), c = request(b.id);
    f.logs.runtime.accept(a, { request: a, state: 'running' });
    const q = f.create();
    q.enqueue(b); q.enqueue(c);
    const move = () => q.reorder(b.id, [b.id, c.id]);
    assert.throws(move, /preceding turn/);
    await until(() => f.logs.read(c.id).frames.at(-1)?.blockedBy === a.id);
    assert.throws(move);
    assert.deepEqual(q.waitingIn(a).requests.map(item => item.state), ['held', 'held']);
    assert.equal(f.calls.length, 0);
  } finally { f.close(); }
});

test('reorder keeps teammate approvals and invalid linked senders protected', () => {
  const f = fixture(new WorkAdmission());
  try {
    const q = f.create(), a = request(), b = request(a.id);
    q.enqueue(a);
    q.enqueue({ ...b, agentContinuationOf: uuidv7() });
    assert.equal(f.logs.read(b.id).frames[1]?.separateTurn, 'linked-continuation');
    assert.throws(() => q.reorder(a.id, [a.id, b.id]), /cannot be reordered/);

    const workerId = uuidv7(), person = { id: uuidv7(), name: 'Owner', handle: null, avatarUrl: null };
    const team = { ...request(), workerId }, human = { ...request(team.id), workerId };
    q.enqueue({ ...team, senderKind: 'agent', teamRequest: {
      id: team.id, destinationId: uuidv7(), prompt: team.prompt, digest: 'a'.repeat(64), status: 'queued',
      sender: { ...person, id: uuidv7(), name: 'Teammate' }, recipient: person,
      repoId: team.repoId, projectName: 'Project', computerId: 'mac', createdAt: new Date().toISOString(),
      target: { workerId, mode: 'worktree', conversationRevision: '0', expectedBranch: 'feature' },
    } });
    q.enqueue(human);
    assert.equal(f.logs.read(team.id).frames[1]?.separateTurn, 'team-request');
    assert.throws(() => q.reorder(human.id, [team.id, human.id], team.id), /cannot be reordered/);
  } finally { f.close(); }
});

test('reorder never swaps independent sessions or crosses checkout modes on a shared lane', () => {
  const f = fixture(new WorkAdmission());
  try {
    const q = f.create(), a = request(), b = request();
    q.enqueue({ ...a, resume: 'first' });
    q.enqueue({ ...b, resume: 'other' });
    assert.throws(() => q.reorder(a.id, [a.id, b.id]), /different sessions/);
    q.enqueue({ ...request(), mode: 'in-place' });
    assert.throws(() => q.reorder(a.id, [a.id, b.id]), /cannot be reordered/);
  } finally { f.close(); }
});

test('a failed commit rolls back links, positions, history, and notifications together', t => {
  const f = fixture(new WorkAdmission());
  try {
    const q = f.create(), a = request(), b = request(a.id), runtime = f.logs.runtime;
    q.enqueue(a); q.enqueue(b);
    const before = runtime.commands(JSON.stringify(['code', 'repo', 'worktree']));
    const records = runtime.list('queue');
    const notified: string[] = [];
    runtime.subscribe(b.id, () => notified.push(b.id));
    const transaction = runtime.transaction.bind(runtime);
    t.mock.method(runtime, 'transaction', (action: () => unknown) => transaction(() => {
      action();
      throw new Error('commit failed');
    }), { times: 1 });
    f.received.length = 0;
    assert.throws(() => q.reorder(a.id, [a.id, b.id]), /commit failed/);
    assert.deepEqual(q.waitingIn(a).requests.map(item => item.request.id), [a.id, b.id]);
    assert.deepEqual(runtime.commands(JSON.stringify(['code', 'repo', 'worktree'])), before);
    assert.deepEqual(runtime.list('queue'), records);
    assert.deepEqual(notified, []);
    assert.deepEqual(f.received, []);
    q.reorder(a.id, [a.id, b.id]);
    assert.deepEqual(notified, [b.id]);
  } finally { f.close(); }
});

test('unlocked moves compare saved origins even when policy checks return no live origin', () => {
  const original = 'github.com/example/app';
  for (const next of [original, 'github.com/other/app', undefined]) {
    let origin: string | undefined = original;
    const f = fixture(new WorkAdmission(), undefined, () => origin);
    try {
      const q = f.create(), a = request(), b = request(a.id);
      q.enqueue(a);
      origin = next;
      q.enqueue(b);
      // Admission can capture a Git remote even while enforcement is off.
      origin = undefined;
      const move = () => q.reorder(a.id, [a.id, b.id]);
      if (next === original) {
        move();
        assert.deepEqual(q.waitingIn(a).requests.map(item => item.request.id), [b.id, a.id]);
        origin = 'github.com/changed/app';
        assert.throws(() => q.reorder(b.id, [b.id, a.id]), /repository changed/);
      } else {
        assert.throws(move, /repository changed/);
        assert.deepEqual(q.waitingIn(a).requests.map(item => item.request.id), [a.id, b.id]);
      }
    } finally { f.close(); }
  }
});

const states = (logs: TurnLogStore, turn: CodeRequest) => logs.read(turn.id).frames.filter(frame => frame.type === 'queue_state');
function waitingTurn(f: ReturnType<typeof fixture>, turn: CodeRequest) {
  const job = { released: 0 } as { released: number; report?: (release?: BackgroundRelease) => void; stopped?: number };
  f.jobs.set(turn.id, job);
  f.gates.set(turn.id, deferred());
  return job;
}

test('a turn waiting on a background job is ended for the next message, without an early batch marker', async () => {
  const f = fixture(), bGate = deferred();
  const a = request(), c = request();
  const attached = {
    images: [{ mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }],
    replyTo: { version: 1 as const, conversationId: 'conversation', messageId: 'message', kind: 'reply' as const, revision: 'a'.repeat(64) },
  };
  const b = { ...request(a.id), ...attached };
  c.afterRequestId = b.id;
  try {
    const q = f.create();
    const job = waitingTurn(f, a);
    f.gates.set(b.id, bGate);
    q.enqueue(a);
    await until(() => f.calls.length === 1);
    assert.equal(states(f.logs, a).at(-1)!.message, 'Waiting for a background job. You can keep chatting.');
    q.enqueue(b);
    q.enqueue(c);
    await until(() => f.calls.length === 2);
    assert.equal(job.released, 1);
    assert.equal(f.calls[1]!.id, b.id);
    assert.equal(f.calls[1]!.resume, `session-${a.id}`);
    assert.deepEqual({ images: f.calls[1]!.images, replyTo: f.calls[1]!.replyTo }, attached);
    assert.equal(f.logs.read(a.id).frames.at(-1)!.type, 'done');
    assert.equal(f.markers.length, 0);
    bGate.resolve();
    await until(() => f.markers.length === 1);
    assert.deepEqual(f.calls.map(call => call.id), [a.id, b.id, c.id]);
  } finally { f.close(); }
});

test('work that resumes, or a paused queue, keeps the next message waiting', async () => {
  const f = fixture();
  const a = request(), b = request(a.id);
  try {
    const q = f.create();
    const job = waitingTurn(f, a);
    q.enqueue(a);
    await until(() => !!job.report);
    await q.control(a.id, 'pause');
    q.enqueue(b);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(job.released, 0);
    job.report!(undefined);
    assert.equal(states(f.logs, a).at(-1)!.message, 'Working…');
    assert.equal(states(f.logs, a).at(-1)!.backgroundWait, undefined);
    await q.control(a.id, 'resume');
    await new Promise(r => setTimeout(r, 30));
    assert.equal(job.released, 0);
    job.report!(() => { job.released++; f.gates.get(a.id)!.resolve(); return () => {}; });
    await until(() => f.calls.length === 2);
    assert.equal(job.released, 1);
  } finally { f.close(); }
});

test('only a person\'s ordinary message ends a person\'s waiting turn, and a kept one says why', async () => {
  const cases: { name: string; next?: Partial<CodeRequest>; running?: Partial<CodeRequest>; changed?: boolean; reason?: RegExp }[] = [
    { name: 'scheduled run', next: { scheduledTaskId: uuidv7() } },
    { name: 'agent', next: { senderKind: 'agent' } },
    { name: 'linked reply running', running: { agentContinuationOf: uuidv7() }, reason: /agent or scheduled turn/ },
    { name: 'command', next: { prompt: '/compact' }, reason: /commands cannot start/ },
    { name: 'fast', next: { fastMode: { provider: 'claude', model: 'opus' } }, reason: /Fast mode/ },
    { name: 'settings', changed: true, reason: /model settings changed/ },
    { name: 'other session', next: { afterRequestId: undefined, resume: 'another' }, reason: /different session/ },
  ];
  for (const item of cases) {
    const f = fixture();
    const a = { ...request(), ...item.running };
    const b = { ...request(a.id), ...item.next };
    try {
      const q = f.create();
      const job = waitingTurn(f, a);
      q.enqueue(a);
      await until(() => !!job.report);
      if (item.changed) f.settings.value = 'changed';
      q.enqueue(b);
      await new Promise(r => setTimeout(r, 20));
      assert.equal(job.released, 0, item.name);
      assert.equal(f.calls.length, 1, item.name);
      const said = states(f.logs, b).at(-1)?.message;
      if (item.reason) assert.match(String(said), item.reason, item.name);
      else assert.equal(said, undefined, item.name);
      f.gates.get(a.id)!.resolve();
    } finally { f.close(); }
  }
});

test('stopping the turn that took over also stops the jobs it was given', async () => {
  for (const stop of [true, false]) {
    const f = fixture();
    const a = request(), b = request(a.id);
    try {
      const q = f.create();
      const job = waitingTurn(f, a);
      f.gates.set(b.id, deferred());
      q.enqueue(a);
      await until(() => f.calls.length === 1);
      q.enqueue(b);
      await until(() => f.calls.length === 2);
      // As when Stop lands before the provider is called: nothing there closes the session.
      if (stop) f.logs.append(b.id, { type: 'cancelled', requestId: b.id });
      f.gates.get(b.id)!.resolve();
      await new Promise(r => setTimeout(r, 30));
      assert.equal(job.stopped ?? 0, stop ? 1 : 0);
    } finally { f.close(); }
  }
});
