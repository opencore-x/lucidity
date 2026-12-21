import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CODE_TURN_TRACE_PREFIX, type HarnessRequest, type CodeTurnTraceRecord } from '@lucidity/shared';

test('failed SQLite admission and replay after reopening produce only one commit mark', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'info', (line: string) => lines.push(line));
  const previous = process.env.LUCIDITY_CODE_TURN_TRACE;
  process.env.LUCIDITY_CODE_TURN_TRACE = '1';
  const { RuntimeStore } = await import('../runtimeStore.js').finally(() => {
    if (previous === undefined) delete process.env.LUCIDITY_CODE_TURN_TRACE;
    else process.env.LUCIDITY_CODE_TURN_TRACE = previous;
  });
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-trace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'runtime.sqlite');
  const id = '0190bd5e-6c3f-7abc-8def-000000002003';
  const request = { id, kind: 'code', senderKind: 'human', repoId: 'synthetic-repo',
    stream: true, queue: true, prompt: 'synthetic-prompt' } satisfies HarnessRequest;
  const cycle = { self: {} };
  cycle.self = cycle;

  const store = new RuntimeStore(file);
  try {
    assert.throws(() => store.accept(request, cycle));
    assert.equal(store.command(id), undefined);
    assert.equal(store.accept(request, { request, state: 'queued' }).duplicate, false);
  } finally { store.close(); }

  const reopened = new RuntimeStore(file);
  try {
    const replayed = reopened.accept(request);
    assert.equal(replayed.duplicate, true);
    assert.deepEqual(replayed.frames.map(frame => frame.type), ['accepted', 'queue_state']);
  } finally { reopened.close(); }
  assert.ok(lines.every(line => line.startsWith(CODE_TURN_TRACE_PREFIX) && !line.includes('synthetic-')));
  const records = lines.map(line => JSON.parse(line.slice(CODE_TURN_TRACE_PREFIX.length)) as CodeTurnTraceRecord);
  assert.ok(records.every(record => record.requestId === id && record.process === records[0]?.process));
  assert.deepEqual(records.map(({ stage, attempt }) => [stage, attempt]), [
    ['sqlite_accept_start', 1], ['sqlite_accept_start', 2], ['sqlite_committed', 2],
    ['sqlite_accept_start', 3], ['duplicate_receipt', 3],
  ]);
});
