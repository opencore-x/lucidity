import assert from 'node:assert/strict';
import test from 'node:test';
import { commandEventRecorder } from './commandEventRecorder';

test('an immediate outcome waits for its event to exist and preserves update order', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const post = new Promise<void>((resolve) => { release = resolve; });
  const recorder = commandEventRecorder(async (_path, options) => {
    calls.push(`${options.method}:${JSON.parse(String(options.body)).outcome}`);
    if (options.method === 'POST') await post;
  });
  const recording = recorder.record({ id: 'id', mode: 'chat', heard: 'Plan this', handledBy: 'lucid', outcome: 'sent' });
  const first = recorder.update('id', { outcome: 'incomplete', ms: 100 });
  const recovered = recorder.update('id', { outcome: 'answered', ms: 200 });
  await Promise.resolve();
  assert.deepEqual(calls, ['POST:sent']);
  release();
  await Promise.all([recording, first, recovered]);
  assert.deepEqual(calls, ['POST:sent', 'PATCH:incomplete', 'PATCH:answered']);
});

test('logging failures settle without rejecting the interaction or blocking another event', async () => {
  const calls: string[] = [];
  const recorder = commandEventRecorder(async (path) => { calls.push(path); throw new Error('offline'); });
  await recorder.record({ id: 'id', mode: 'fast', heard: 'Open tasks', handledBy: 'phone', outcome: 'done' });
  await recorder.update('id', { outcome: 'undone' });
  assert.equal(calls.length, 2);
});
