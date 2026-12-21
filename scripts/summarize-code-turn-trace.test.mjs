import assert from 'node:assert/strict';
import test from 'node:test';
import { CODE_TURN_TRACE_PREFIX } from '../packages/shared/src/codeTurnTrace.ts';
import { summarizeCodeTurnTrace } from './summarize-code-turn-trace.mjs';

const id = n => `0190bd5e-6c3f-7abc-8def-${String(n).padStart(12, '0')}`;
const record = (n, role, stage, monotonicMs, attempt, instance = 1) => CODE_TURN_TRACE_PREFIX + JSON.stringify({
  requestId: id(n), stage, process: `${role}/00000000-0000-4000-8000-${String(instance).padStart(12, '0')}`,
  monotonicMs, attempt,
});
const sample = [
  record(1, 'renderer', 'submit', 400),
  record(1, 'renderer', 'transcript_committed', 536),
  record(1, 'renderer', 'transcript_frame', 552),
  record(1, 'desktop', 'submit_received', 100),
  record(1, 'desktop', 'outbox_save_start', 104),
  record(1, 'desktop', 'outbox_saved', 110),
  record(1, 'desktop', 'transport_attempt', 112, 1),
  record(1, 'desktop', 'socket_write', 113, 1),
  record(1, 'desktop', 'acceptance_observed', 129),
  record(1, 'relay', 'relay_received', 500, 1),
  record(1, 'relay', 'relay_forwarded', 501, 1),
  record(1, 'daemon', 'daemon_received', 210, 1),
  record(1, 'daemon', 'sqlite_accept_start', 211, 1),
  record(1, 'daemon', 'sqlite_committed', 220, 1),
  record(1, 'daemon', 'queue_started', 225),
  record(1, 'daemon', 'provider_pipeline_start', 230),
  record(1, 'daemon', 'provider_setup_start', 233, 1),
  record(1, 'daemon', 'provider_ready', 263, 1),
  record(1, 'daemon', 'inference_dispatch', 265, 1),
  record(1, 'daemon', 'provider_first_delta', 345, 1),
  record(1, 'daemon', 'delta_committed', 346),
  record(1, 'desktop', 'desktop_first_delta', 230),
  record(2, 'desktop', 'submit_received', 300),
  record(2, 'desktop', 'transport_attempt', 315, 1),
  record(2, 'desktop', 'socket_write', 317, 1),
  record(2, 'relay', 'relay_received', 700, 1),
  record(2, 'relay', 'relay_unrouted', 701, 1),
  record(2, 'desktop', 'transport_attempt', 415, 2),
  record(2, 'desktop', 'socket_write', 416, 2),
  record(2, 'relay', 'relay_received', 800, 2),
  record(2, 'relay', 'relay_forwarded', 803, 2),
  record(2, 'daemon', 'daemon_received', 103, 1),
  record(2, 'daemon', 'sqlite_accept_start', 104, 1),
  record(2, 'daemon', 'sqlite_committed', 118, 1),
  record(2, 'desktop', 'acceptance_observed', 450),
  record(2, 'daemon', 'duplicate_receipt', 80, 1, 2),
  record(2, 'daemon', 'queue_started', 81, undefined, 2),
  record(3, 'renderer', 'submit', 900),
  record(3, 'desktop', 'submit_received', 600),
  record(3, 'desktop', 'transport_attempt', 615, 1),
  record(3, 'desktop', 'socket_write', 616, 1),
];

if (process.argv.includes('--sample')) {
  for (const line of sample) console.log(line);
} else {
  test('summary counts attempts and missing stages, and compares clocks only within an instance', async () => {
    const report = await summarizeCodeTurnTrace([
      ...sample, sample[0], CODE_TURN_TRACE_PREFIX + 'bad input',
      record(4, 'daemon', 'daemon_received', 3, 1), CODE_TURN_TRACE_PREFIX + 'limit reached',
    ]);
    assert.equal(report.submitted, 3);
    assert.equal(report.unmatchedRequestIds, 1);
    assert.equal(report.invalidLines, 1);
    assert.equal(report.limitMarkers, 1);
    assert.deepEqual(report.coverage.daemon_received, { observed: 2, missing: 1 });
    assert.deepEqual(report.coverage.transcript_frame, { observed: 1, missing: 2 });
    assert.equal(report.observations.transport_attempt, 4);
    assert.equal(report.observations.duplicate_receipt, 1);
    assert.deepEqual(report.milliseconds['relay receipt to forward'], { n: 2, p50: 1, p95: 3 });
    assert.deepEqual(report.milliseconds['SQLite acceptance transaction'], { n: 2, p50: 9, p95: 14 });
    assert.deepEqual(report.milliseconds['SQLite commit to queue start'], { n: 1, p50: 5, p95: 5 });
    assert.deepEqual(report.milliseconds['submit to transcript frame'], { n: 1, p50: 152, p95: 152 });
  });
}
