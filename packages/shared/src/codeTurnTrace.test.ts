import assert from 'node:assert/strict';
import test from 'node:test';
import { CODE_TURN_TRACE_PREFIX, createCodeTurnTrace } from './codeTurnTrace.js';

const id = '0190bd5e-6c3f-7abc-8def-000000002003';

test('trace is opt-in, allowlisted and bounded across all requests', () => {
  const lines: string[] = [];
  const options = { write: (line: string) => lines.push(line), now: () => 5, limit: 3 };
  const disabled = createCodeTurnTrace('desktop', false, options);
  assert.equal(disabled.now(), undefined);
  assert.equal(disabled.first(id, 'submit'), false);
  assert.equal(lines.length, 0);

  const trace = createCodeTurnTrace('desktop', true, options);
  assert.equal(trace.first('/private/path', 'submit'), false);
  assert.equal(trace.first(id, 'submit', 0), true);
  assert.equal(trace.first(id, 'submit', 2), false);
  assert.equal(trace.next(id, 'transport_attempt', 7), 1);
  assert.equal(trace.next(id, 'transport_attempt', 13), 2);
  assert.equal(trace.next(id, 'transport_attempt', 14), undefined);
  assert.equal(lines.at(-1), CODE_TURN_TRACE_PREFIX + 'limit reached');
  const records = lines.slice(0, -1).map(line => JSON.parse(line.slice(CODE_TURN_TRACE_PREFIX.length)));
  const process = records[0].process;
  assert.match(process, /^desktop\/[a-f0-9-]{36}$/);
  assert.deepEqual(records, [
    { requestId: id, stage: 'submit', process, monotonicMs: 0 },
    { requestId: id, stage: 'transport_attempt', process, monotonicMs: 7, attempt: 1 },
    { requestId: id, stage: 'transport_attempt', process, monotonicMs: 13, attempt: 2 },
  ]);
});

test('each process instance has its own clock identity and sink failures stay local', () => {
  const lines: string[] = [];
  const write = (line: string) => lines.push(line);
  createCodeTurnTrace('daemon', true, { write }).first(id, 'sqlite_committed');
  createCodeTurnTrace('daemon', true, { write }).first(id, 'sqlite_committed');
  const process = lines.map(line => JSON.parse(line.slice(CODE_TURN_TRACE_PREFIX.length)).process);
  assert.notEqual(process[0], process[1]);
  assert.doesNotThrow(() => createCodeTurnTrace('daemon', true, {
    write: () => { throw new Error('unavailable sink'); },
  }).first(id, 'sqlite_committed'));
});
