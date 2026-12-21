import assert from 'node:assert/strict';
import test from 'node:test';
import { report, statusStage, type Mark } from './report.js';

test('a retry waiting on recovery cannot inflate relay or admission intervals', () => {
  const stages = (id: string, entries: [string, number][]): Mark[] => entries.map(([stage, ms]) => ({ id, stage, ms }));
  const result = report([
    ...stages('retried', [['submit', 0], ['saved', 1], ['attempt', 2], ['attempt', 342],
      ['relayIngress', 344], ['relayForward', 345], ['acceptBegin', 346], ['commit', 349], ['provider', 353]]),
    ...stages('one-attempt', [['submit', 400], ['saved', 401], ['attempt', 402], ['relayIngress', 404],
      ['relayForward', 405], ['acceptBegin', 406], ['commit', 409], ['provider', 413]]),
  ], {});

  assert.deepEqual(result.latency['attempt→relayIngress'], { n: 1, p50Ms: 2, p95Ms: 2, p99Ms: 2 });
  assert.deepEqual(result.latency['attempt→acceptBegin'], { n: 1, p50Ms: 4, p95Ms: 4, p99Ms: 4 });
  assert.deepEqual(result.latency['acceptBegin→commit'], { n: 1, p50Ms: 3, p95Ms: 3, p99Ms: 3 });
  assert.deepEqual(result.latency['commit→provider'], { n: 2, p50Ms: 4, p95Ms: 4, p99Ms: 4 });
  assert.deepEqual(result.recovery.firstAttemptToRetry, { n: 1, p50Ms: 340, p95Ms: 340, p99Ms: 340 });
  assert.deepEqual(result.recovery.firstAttemptToCommit, { n: 1, p50Ms: 347, p95Ms: 347, p99Ms: 347 });
  assert.equal(result.retries, 1);
});

test('only a matching, explicit missing receipt counts as missing', () => {
  assert.equal(statusStage('turn', { requestId: 'turn', state: 'missing' }), 'statusMissing');
  assert.equal(statusStage('turn', { requestId: 'turn', state: 'accepted' }), 'statusAccepted');
  assert.equal(statusStage('turn', { requestId: 'turn', state: 'unavailable' }), 'statusUnavailable');
  assert.equal(statusStage('turn'), 'statusUnknown');
  assert.equal(statusStage('turn', { requestId: 'turn' }), 'statusUnknown');
  assert.equal(statusStage('turn', { requestId: 'other', state: 'missing' }), 'statusUnknown');
});

test('acceptance percentiles retain the measured sample count and omit absent acknowledgements', () => {
  const marks: Mark[] = [{ id: 'missing', stage: 'submit', ms: 0 }];
  for (let ms = 1; ms <= 100; ms++) {
    marks.push({ id: String(ms), stage: 'submit', ms: 0 }, { id: String(ms), stage: 'senderAck', ms });
  }
  const result = report(marks, {});
  assert.equal(result.turns, 101);
  assert.deepEqual(result.latency['submit→senderAck'], { n: 100, p50Ms: 50, p95Ms: 95, p99Ms: 99 });
});
