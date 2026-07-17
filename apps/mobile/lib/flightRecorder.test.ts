// Pure-logic tests for the flight recorder's state machine + persistence (#314). Run with
// `pnpm --filter @lucidity/mobile test` (node:test via tsx, like the daemon's suite). The
// module under test imports no React/expo, so it runs under plain node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FlightRecorder, type TurnRecord, type FlightRecorderStore } from './flightRecorder';

// Deterministic clock so timestamps are predictable.
function clock() {
  let t = 1000;
  return () => (t += 1);
}
const opts = () => ({ now: clock() });

test('happy path: socket send → streaming → done', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  assert.equal(r.get('a')!.state, 'sent');
  assert.equal(r.get('a')!.transport, 'socket');
  r.frame('a', 1);
  r.frame('a', 2);
  assert.equal(r.get('a')!.state, 'streaming');
  assert.equal(r.get('a')!.frames, 2);
  assert.equal(r.get('a')!.seq, 2);
  r.done('a');
  assert.equal(r.get('a')!.state, 'done');
  assert.ok(r.get('a')!.endedAt);
});

test('queued path: outbox → flushQueued → sent', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'code', 'outbox');
  assert.equal(r.get('a')!.state, 'queued');
  r.flushQueued();
  assert.equal(r.get('a')!.state, 'sent');
});

test('stale send flags outbound-loss tell', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'outbox', true);
  const rec = r.get('a')!;
  assert.equal(rec.state, 'queued');
  assert.equal(rec.staleSend, true);
});

test('timeout → lost → recovered → streaming → done', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  r.timeout('a');
  assert.equal(r.get('a')!.state, 'timeout');
  r.lost('a');
  assert.equal(r.get('a')!.state, 'lost');
  r.recovered('a');
  assert.equal(r.get('a')!.state, 'recovered');
  r.frame('a', 1);
  assert.equal(r.get('a')!.state, 'streaming');
  r.done('a');
  assert.equal(r.get('a')!.state, 'done');
});

test('lost → gaveUp stamps endedAt, stays lost', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  r.lost('a');
  r.gaveUp('a');
  const rec = r.get('a')!;
  assert.equal(rec.state, 'lost');
  assert.ok(rec.endedAt);
  assert.equal(rec.transitions.at(-1)!.detail, 'gave up');
});

test('error and cancelled are terminal', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  r.error('a', 'boom');
  assert.equal(r.get('a')!.state, 'error');
  const r2 = new FlightRecorder(opts());
  r2.send('b', 'code', 'socket');
  r2.cancelled('b');
  assert.equal(r2.get('b')!.state, 'cancelled');
});

test('late frame after terminal does not reopen', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  r.done('a');
  r.frame('a', 5); // a stray replayed frame
  assert.equal(r.get('a')!.state, 'done');
});

test('session-reset flag survives to done', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  r.frame('a', 1);
  r.sessionReset('a');
  r.done('a');
  const rec = r.get('a')!;
  assert.equal(rec.sessionReset, true);
  assert.equal(rec.state, 'done');
});

test('untracked kinds are ignored', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'repos', 'socket');
  assert.equal(r.get('a'), undefined);
  r.frame('a', 1); // no-op on unknown id
  r.done('a');
  assert.equal(r.list().length, 0);
});

test('retry and pull flags', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  r.retry('a');
  r.pull('a');
  const rec = r.get('a')!;
  assert.equal(rec.retried, true);
  assert.equal(rec.pulled, true);
});

test('pull records sinceSeq, frames received, and a done outcome (#178)', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'code', 'socket');
  r.frame('a', 1); // one live frame before the drop
  r.lost('a');
  r.pull('a', 1); // resume from seq 1
  r.frame('a', 2);
  r.frame('a', 3); // the pull brought back two frames
  r.done('a', 3);
  const details = r
    .get('a')!
    .transitions.map((t) => t.detail)
    .filter(Boolean);
  assert.ok(details.includes('pull since=1'), details.join(' | '));
  assert.ok(details.includes('pull since=1 got=2 → done'), details.join(' | '));
});

test('a pull that brings back nothing then gives up is the #178 tell', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'code', 'socket');
  r.lost('a');
  r.pull('a', 4);
  // no frames come back — the daemon errored the pull
  r.gaveUp('a', 'pull unrecoverable');
  const details = r.get('a')!.transitions.map((t) => t.detail);
  assert.ok(details.includes('pull since=4 got=0 → pull unrecoverable'), details.join(' | '));
  assert.equal(details.at(-1), 'gave up'); // still stamps the cut-off
});

test('a deferred pull records what it fetched, and a re-pull starts fresh', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'code', 'socket');
  r.lost('a');
  r.pull('a', 2);
  r.frame('a', 3); // one frame arrived before the daemon went offline
  r.pullDeferred('a', 'daemon offline');
  let details = r.get('a')!.transitions.map((t) => t.detail);
  assert.ok(details.includes('pull since=2 got=1 → deferred (daemon offline)'), details.join(' | '));
  // A re-issued pull accounts only for its own frames, not the earlier one's.
  r.pull('a', 3);
  r.done('a', 3);
  details = r.get('a')!.transitions.map((t) => t.detail);
  assert.ok(details.includes('pull since=3 got=0 → done'), details.join(' | '));
});

test('records the resume sent and the sessionId returned (SESSION_SWAP data)', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket', false, 'sess-1'); // asked to continue sess-1
  r.frame('a', 1);
  r.session('a', 'sess-2'); // daemon answered on a DIFFERENT session
  r.done('a');
  const rec = r.get('a')!;
  assert.equal(rec.resume, 'sess-1');
  assert.equal(rec.sessionId, 'sess-2');
  // No resume + no session id on a fresh turn — the detector must stay silent.
  const r2 = new FlightRecorder(opts());
  r2.send('b', 'ask', 'socket');
  r2.done('b');
  assert.equal(r2.get('b')!.resume, undefined);
  assert.equal(r2.get('b')!.sessionId, undefined);
});

test('~N cap evicts oldest', () => {
  const r = new FlightRecorder({ ...opts(), maxTurns: 3 });
  for (const id of ['a', 'b', 'c', 'd']) r.send(id, 'ask', 'socket');
  const ids = r.list().map((t) => t.requestId);
  assert.deepEqual(ids, ['b', 'c', 'd']);
  assert.equal(r.get('a'), undefined);
});

test('transitions are capped', () => {
  const r = new FlightRecorder(opts());
  r.send('a', 'ask', 'socket');
  for (let i = 0; i < 200; i++) {
    r.lost('a');
    r.recovered('a');
  }
  const rec = r.get('a')!;
  assert.ok(rec.transitions.length <= 40, `transitions ${rec.transitions.length}`);
  // The origin transition is preserved.
  assert.equal(rec.transitions[0]!.state, 'sent');
});

test('persistence round-trip via store + hydrate dedup', async () => {
  let disk: TurnRecord[] | null = null;
  const store: FlightRecorderStore = {
    async load() {
      return disk;
    },
    async save(records) {
      disk = records;
    },
  };
  // Synchronous save scheduler so flush is deterministic in the test.
  const r = new FlightRecorder({ now: clock(), store, scheduleSave: (f) => f() });
  r.send('a', 'ask', 'socket');
  r.frame('a', 3);
  r.done('a');
  await r.flush();
  const saved = disk as TurnRecord[] | null;
  assert.ok(saved, 'expected a save to disk');
  assert.equal(saved.length, 1);
  assert.equal(saved[0]!.state, 'done');
  assert.equal(saved[0]!.seq, 3);

  // A fresh recorder hydrates from disk and doesn't duplicate on a second hydrate.
  const r2 = new FlightRecorder({ now: clock(), store, scheduleSave: (f) => f() });
  await r2.hydrate();
  await r2.hydrate();
  assert.equal(r2.list().length, 1);
  assert.equal(r2.get('a')!.state, 'done');
});
