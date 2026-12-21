import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { uuidv7 } from '../../apps/api/test-fixtures/codeReliability.js';
import { TurnLogStore, type TurnFrame } from '../../apps/daemon/src/turnLog.js';
import { dispatchRequest, type DispatchDeps } from '../../apps/daemon/src/room/client.js';
import { DurableTurnQueue } from '../../apps/daemon/src/room/turnQueue.js';
import { LaneQueue } from '../../apps/daemon/src/queue.js';
import { conversationKey } from '../../apps/daemon/src/runtimeStore.js';
import { daemonProfiler } from './profile.js';

const [eventCount = 100_000, completedEntries = 5_000, samples = 20] = process.argv.slice(2).map(Number);
assert.ok(Number.isSafeInteger(eventCount) && eventCount >= 2 && eventCount <= 1_000_000);
assert.ok(Number.isSafeInteger(completedEntries) && completedEntries >= 0 && completedEntries <= 50_000);
assert.ok(Number.isSafeInteger(samples) && samples > 0 && samples <= 50);

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'code-storage-probe-'));
  const logs = new TurnLogStore({ dir });
  const db = new DatabaseSync(join(dir, 'runtime.sqlite'));
  const request = { id: uuidv7(), kind: 'code', repoId: 'fixture', prompt: 'Synthetic', stream: true, queue: true } as const;
  let queue: DurableTurnQueue | undefined;
  try {
    const row = db.prepare("INSERT INTO runs (id, conversation, state, cursor, terminal, updated) VALUES (?, ?, 'done', ?, ?, 0)");
    const event = db.prepare('INSERT INTO events VALUES (?, ?, ?)');
    const savedQueue = db.prepare("INSERT INTO records VALUES ('queue', ?, ?)");
    const storageBefore = performance.now();
    db.exec('BEGIN IMMEDIATE');
    const terminal = { requestId: request.id, seq: eventCount, type: 'done' };
    const conversation = conversationKey(request);
    row.run(request.id, conversation, eventCount, JSON.stringify(terminal));
    for (let seq = 1; seq < eventCount; seq++)
      event.run(request.id, seq, JSON.stringify({ requestId: request.id, seq, type: 'delta', text: 'Fixture' }));
    event.run(request.id, eventCount, JSON.stringify(terminal));
    for (let i = 0; i < completedEntries; i++) {
      const former = { ...request, id: uuidv7() };
      savedQueue.run(former.id, JSON.stringify({ request: former, state: 'done' }));
    }
    db.exec('COMMIT');
    const seedMs = performance.now() - storageBefore;
    const seededBytes = Number(db.prepare('PRAGMA page_count').get().page_count) *
      Number(db.prepare('PRAGMA page_size').get().page_size);
    const probe = daemonProfiler();
    // Exercise opening an existing ledger without an index, including any
    // one-time work the candidate does to make its indexed lookups available.
    db.exec('DROP INDEX IF EXISTS events_session_lookup');
    const reopened = probe.wrap('openExistingRuntime', () => new TurnLogStore({ dir }))();
    reopened.close();
    const fail = (): never => { throw new Error('The storage probe cannot execute a provider or mutate a turn'); };
    const frames: TurnFrame[] = [];
    const deps: DispatchDeps = {
      turnLogs: logs, logger: () => {}, askContext: fail, briefingContext: fail, send: fail,
      sendRaw: frame => frames.push(frame as TurnFrame),
      harness: { ask: fail, askStream: fail, briefing: fail, briefingStream: fail, attentionBoard: fail, journal: fail },
    };
    const pull = probe.wrap('suffixPull', () => dispatchRequest(JSON.stringify({
      kind: 'pull', id: uuidv7(), targetId: request.id, sinceSeq: eventCount - 2,
    }), deps));
    const latest = probe.wrap('latestSession', () => logs.runtime.latestSession(conversation));
    queue = probe.wrap('queueRestore', () => new DurableTurnQueue({
      dir: logs.queueDirectory(), logs, lanes: new LaneQueue(), sendRaw: () => {},
      execute: fail, ready: () => false,
    }))();
    const waiting = probe.wrap('queueWaiting', () => queue!.waitingIn({ repoId: request.repoId, mode: 'worktree' }));
    const enqueue = probe.wrap('queueEnqueue', () => queue!.enqueue({ ...request, id: uuidv7(), senderKind: 'human' }));
    await delay(15);
    for (let i = 0; i < samples; i++) {
      assert.equal(latest(), undefined);
      frames.length = 0;
      await pull();
      assert.deepEqual(frames.map(frame => frame.seq), [eventCount - 1, eventCount]);
      assert.equal(waiting().requests.length, i);
      enqueue();
      await delay(12);
    }
    console.log(JSON.stringify({ eventCount, completedEntries, seedMs, seededBytes, ...probe.finish() }, null, 2));
  } finally {
    queue?.stop();
    db.close();
    logs.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
