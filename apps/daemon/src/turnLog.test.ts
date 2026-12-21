import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  utimesSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { TurnLogStore } from './turnLog.js';

const rid = (n: number) =>
  `0190bd5e-6c3f-7abc-8def-${String(n).padStart(12, '0')}`;

function tmpStore(opts: { now?: () => number; maxBytes?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-turns-'));
  const store = new TurnLogStore({ dir, ...opts });
  return {
    dir,
    store,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('append stamps a monotonic seq from 1 and read returns frames in order', () => {
  const { store, cleanup } = tmpStore();
  try {
    const f1 = store.append(rid(1), {
      type: 'delta',
      requestId: rid(1),
      text: 'he',
    });
    const f2 = store.append(rid(1), {
      type: 'delta',
      requestId: rid(1),
      text: 'llo',
    });
    const f3 = store.append(rid(1), {
      type: 'done',
      requestId: rid(1),
      text: 'hello',
    });
    assert.deepEqual([f1.seq, f2.seq, f3.seq], [1, 2, 3]);

    const state = store.read(rid(1));
    assert.equal(state.exists, true);
    assert.equal(state.maxSeq, 3);
    assert.equal(state.terminated, true);
    assert.deepEqual(
      state.frames.map((f) => [f.seq, f.text ?? f.type]),
      [
        [1, 'he'],
        [2, 'llo'],
        [3, 'hello'],
      ],
    );
  } finally {
    cleanup();
  }
});

test('read of a turn with no log file → exists:false, nothing to replay', () => {
  const { store, cleanup } = tmpStore();
  try {
    const state = store.read(rid(99));
    assert.deepEqual(state, {
      exists: false,
      frames: [],
      maxSeq: 0,
      terminated: false,
    });
  } finally {
    cleanup();
  }
});

test('a suffix pull imports the complete old JSONL receipt and preserves its cursor', () => {
  const { dir, store, cleanup } = tmpStore();
  try {
    const id = rid(12);
    const frames = [
      { seq: 1, type: 'accepted', requestId: id },
      { seq: 3, type: 'delta', requestId: id, text: 'Recovered' },
      { seq: 4, type: 'done', requestId: id, text: 'Recovered' },
    ];
    writeFileSync(join(dir, `${id}.jsonl`), frames.map(frame => JSON.stringify(frame)).join('\n'));
    assert.deepEqual(store.read(id, 2), { exists: true, frames: frames.slice(1), maxSeq: 4, terminated: true });
    assert.deepEqual(store.read(id, 4), { exists: true, frames: [], maxSeq: 4, terminated: true });
    assert.deepEqual(store.read(id).frames, frames, 'import retains the prefix for an earlier cursor');
    const db = new DatabaseSync(join(dir, 'runtime.sqlite'));
    try {
      db.prepare('UPDATE events SET frame=? WHERE run_id=? AND seq=1').run('not JSON', id);
    } finally { db.close(); }
    assert.deepEqual(store.read(id, 2).frames, frames.slice(1), 'already seen frames are never decoded');
    assert.deepEqual(store.read(rid(13), 8), { exists: false, frames: [], maxSeq: 0, terminated: false });
  } finally {
    store.close();
    cleanup();
  }
});

test('only done/error/cancelled mark terminated — code_result/tool_call do not', () => {
  const { store, cleanup } = tmpStore();
  try {
    store.append(rid(2), {
      type: 'tool_call',
      requestId: rid(2),
      name: 'Bash',
    });
    store.append(rid(2), {
      type: 'code_result',
      requestId: rid(2),
      branch: 'b',
      diff: 'd',
    });
    assert.equal(store.read(rid(2)).terminated, false);
    store.append(rid(2), { type: 'done', requestId: rid(2), text: 'x' });
    assert.equal(store.read(rid(2)).terminated, true);
  } finally {
    cleanup();
  }
});

test('seq continues across a daemon restart (a fresh store re-seeds from disk)', () => {
  const { dir, store, cleanup } = tmpStore();
  try {
    store.append(rid(3), { type: 'delta', requestId: rid(3), text: 'a' });
    store.append(rid(3), { type: 'delta', requestId: rid(3), text: 'b' });
    // New store on the same dir = the daemon restarted mid-turn.
    const store2 = new TurnLogStore({ dir });
    const f = store2.append(rid(3), {
      type: 'delta',
      requestId: rid(3),
      text: 'c',
    });
    assert.equal(f.seq, 3, 'resumes from the file maxSeq, not from 1');
    assert.deepEqual(
      store2.read(rid(3)).frames.map((x) => x.seq),
      [1, 2, 3],
    );
  } finally {
    cleanup();
  }
});

test('diagnostic export byte cap never creates gaps in durable replay', () => {
  // Tiny cap so the second delta is over it. The final `done` must still land.
  const { store, cleanup } = tmpStore({ maxBytes: 40 });
  try {
    store.append(rid(4), {
      type: 'delta',
      requestId: rid(4),
      text: 'x'.repeat(80),
    });
    // Now over cap: this delta is dropped from disk (still returned/stamped for the wire).
    const dropped = store.append(rid(4), {
      type: 'delta',
      requestId: rid(4),
      text: 'y',
    });
    assert.equal(
      dropped.seq,
      2,
      'seq still advances even when the delta is not persisted',
    );
    // Terminal is always persisted regardless of the cap.
    store.append(rid(4), { type: 'done', requestId: rid(4), text: 'final' });

    const seqs = store.read(rid(4)).frames.map((f) => f.seq);
    assert.ok(seqs.includes(2), 'the over-cap delta remains durably replayable');
    assert.ok(seqs.includes(3), 'the terminal was written despite the cap');
    assert.equal(store.read(rid(4)).terminated, true);
  } finally {
    cleanup();
  }
});

test('read skips a torn/partial line without throwing', () => {
  const { dir, store, cleanup } = tmpStore();
  try {
    const good1 = JSON.stringify({
      type: 'delta',
      requestId: rid(5),
      text: 'a',
      seq: 1,
    });
    const good2 = JSON.stringify({
      type: 'done',
      requestId: rid(5),
      text: 'a',
      seq: 2,
    });
    writeFileSync(
      join(dir, `${rid(5)}.jsonl`),
      `${good1}\n{"partial":`,
      'utf8',
    );
    // The half-written line is skipped; the good frame survives.
    const state = store.read(rid(5));
    assert.equal(state.frames.length, 1);
    assert.equal(state.maxSeq, 1);
    // Continue the imported turn through the ledger; the old source remains untouched.
    store.append(rid(5), JSON.parse(good2));
    assert.equal(store.read(rid(5)).frames.length, 2);
  } finally {
    cleanup();
  }
});

test('prune deletes logs older than maxAge and keeps fresh ones', () => {
  let now = 10_000_000_000;
  const { dir, store, cleanup } = tmpStore({ now: () => now });
  try {
    store.append(rid(6), { type: 'done', requestId: rid(6), text: 'old' });
    store.append(rid(7), { type: 'done', requestId: rid(7), text: 'new' });
    const oldPath = join(dir, `${rid(6)}.jsonl`);
    // Backdate the old turn's mtime by 25h.
    const oldSec = (now - 25 * 60 * 60 * 1000) / 1000;
    utimesSync(oldPath, oldSec, oldSec);
    store.prune(24 * 60 * 60 * 1000);
    assert.equal(existsSync(oldPath), false, 'stale log pruned');
    assert.equal(store.read(rid(6)).frames.at(-1)?.text, 'old', 'conversation survives export retention');
    assert.equal(
      existsSync(join(dir, `${rid(7)}.jsonl`)),
      true,
      'fresh log kept',
    );
  } finally {
    cleanup();
  }
});
