import test from 'node:test';
import assert from 'node:assert/strict';
import { createPerfMeter, perfLines } from './perfMeter';

test('the meter reports frame percentiles, stalls, timers and counts since the last reset', () => {
  let clock = 0;
  const meter = createPerfMeter(() => clock);
  for (const ms of [16, 16, 16, 17, 60, 120]) meter.frame(ms);
  assert.equal(meter.time('receiptKey', () => { clock += 4; return 'key'; }), 'key');
  meter.time('receiptKey', () => { clock += 10; });
  assert.throws(() => meter.time('receiptKey', () => { clock += 1; throw new Error('boom'); }), /boom/);
  meter.count('chat.render', 3);
  meter.set('chat.messages', 250);
  clock += 985;
  const reading = meter.read();
  assert.equal(reading.windowMs, 1000);
  assert.deepEqual(reading.frames, { samples: 6, p50: 17, p95: 120, max: 120, over50: 2, over100: 1 });
  assert.deepEqual(reading.timers.receiptKey, { count: 3, totalMs: 15, maxMs: 10 });
  assert.equal(reading.counts['chat.render'], 3);
  const lines = Object.fromEntries(perfLines(reading));
  assert.equal(lines['receipt scan ms'], '5.0 avg, 10 max, 3x');
  assert.equal(lines['redraws per keystroke'], 'type to measure');
  meter.reset();
  const cleared = meter.read();
  assert.equal(cleared.frames.samples, 0);
  assert.deepEqual(cleared.timers, {});
  assert.equal(cleared.context['chat.messages'], 250, 'what is being measured survives a reset');
});
