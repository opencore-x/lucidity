import assert from 'node:assert/strict';
// @ts-expect-error Node 22 runtime API, with Node 20 type declarations in this checkout.
import type { DatabaseSync } from 'node:sqlite';
import { CodeRequestSchema } from '../../apps/api/test-fixtures/codeReliability.js';
import { conversationKey } from '../../apps/daemon/src/runtimeStore.js';

const EVENTS_PER_RUN = 200;
const START = Date.UTC(2026, 0, 1);

/** Seed the ordinary ledger tables, including completed queue records. The
 * measured sends and recovery always write through the daemon's normal APIs. */
export function seedHistory(db: DatabaseSync, workerIds: string[], events: number, sessions: boolean): number {
  const run = db.prepare('INSERT INTO runs (id, command, conversation, state, cursor, terminal, updated) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const event = db.prepare('INSERT INTO events (run_id, seq, frame) VALUES (?, ?, ?)');
  const queue = db.prepare("INSERT INTO records (bucket, id, value) VALUES ('queue', ?, ?)");
  db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try {
    let remaining = events;
    let runIndex = 0;
    while (remaining > 0) {
      const id = `019b76da-a800-7000-8000-${String(runIndex + 1).padStart(12, '0')}`;
      const workerId = workerIds[runIndex % workerIds.length]!;
      const request = CodeRequestSchema.parse({
        id, kind: 'code', repoId: 'fixture-repo', workerId, mode: 'worktree',
        prompt: 'Synthetic history', stream: true, queue: true,
      });
      const cursor = Math.min(EVENTS_PER_RUN, remaining);
      const ts = new Date(START + runIndex).toISOString();
      const terminal = { type: 'done', requestId: id, seq: cursor, ts, text: 'Archived fixture reply',
        ...(sessions ? { sessionId: `fixture-session-${workerId}` } : {}) };
      const accepted = { type: 'accepted', requestId: id, ts, seq: 1,
        scope: { kind: 'code', repoId: request.repoId, workerId, mode: request.mode } };
      run.run(id, JSON.stringify(request), conversationKey(request), 'done', cursor,
        JSON.stringify(terminal), START + runIndex);
      queue.run(id, JSON.stringify({ request, state: 'done' }));
      for (let seq = 1; seq <= cursor; seq++) {
        const frame = seq === cursor ? terminal : seq === 1 ? accepted :
          { type: 'delta', requestId: id, seq, ts, text: 'Synthetic history delta. ' };
        event.run(id, seq, JSON.stringify(frame));
      }
      runIndex++;
      remaining -= cursor;
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const stored = db.prepare('SELECT count(*) AS count FROM events').get()?.count;
  assert.equal(stored, events);
  return events;
}
