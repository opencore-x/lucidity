import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTurnTiming, turnElapsedSeconds, type TurnTiming } from './turnTiming.js';

test('queue time is excluded and replay keeps the original execution interval', () => {
  let timing: TurnTiming = {};
  const frames = [
    { type: 'accepted', at: 1_000 }, { type: 'queue_state', state: 'queued', at: 2_000 },
    { type: 'queue_state', state: 'running', at: 10_000 },
    { type: 'compaction', phase: 'start', at: 20_000 },
    { type: 'approval_request', at: 30_000 }, { type: 'done', at: 70_000 },
  ];
  timing = frames.slice(0, 2).reduce(applyTurnTiming, timing);
  assert.equal(turnElapsedSeconds(timing, 5_000), undefined);
  timing = frames.reduce(applyTurnTiming, timing);
  assert.deepEqual(timing, { startedAt: 10_000, finishedAt: 70_000 });
  assert.equal(turnElapsedSeconds(timing, 100_000), 60);
  assert.deepEqual(frames.reduce(applyTurnTiming, timing), timing);
});

test('running elapsed time survives view changes; missing historical timestamps stay unknown', () => {
  const timing = applyTurnTiming({}, { type: 'session', at: 10_000 });
  assert.equal(turnElapsedSeconds(timing, 20_000), 10);
  assert.equal(turnElapsedSeconds(JSON.parse(JSON.stringify(timing)), 55_000), 45);
  assert.equal(turnElapsedSeconds(timing, 5_000), 0);
  assert.deepEqual(applyTurnTiming({}, { type: 'done' }), {});
  assert.deepEqual(applyTurnTiming({}, { type: 'delta', at: NaN }), {});
});
