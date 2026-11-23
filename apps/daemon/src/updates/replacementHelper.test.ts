import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openReplacementHelper, type ReplacementDriver } from './replacementHelper.js';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';

const supported = process.platform === 'darwin' || process.platform === 'win32';
const intent = () => ({ id: randomUUID(), installation: 'fixture-installation', requestHash: 'a'.repeat(64) });
const names = ['drain', 'detach', 'replace', 'start', 'verify', 'resume'] as const;
function driver(calls: string[], fail?: string): ReplacementDriver {
  return Object.fromEntries(names.map(name => [name, async () => {
    calls.push(name); if (name === fail) throw Error('uncertain effect');
  }])) as unknown as ReplacementDriver;
}

test('helper serializes callers and retains immutable ownership across reopen', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t), request = intent(), calls: string[] = [];
  const helper = await openReplacementHelper(directory, request);
  try {
    await assert.rejects(openReplacementHelper(directory, request));
    const operation = helper.run(driver(calls)); assert.equal(helper.run(driver(calls)), operation);
    await operation; assert.deepEqual(calls, names); assert.equal(helper.read().phase, 'complete');
    await helper.run(driver(calls)); assert.deepEqual(calls, names);
  } finally { await helper.close(); }
  const reopened = await openReplacementHelper(directory, request);
  try { assert.equal(reopened.read().phase, 'complete'); } finally { await reopened.close(); }
  await assert.rejects(openReplacementHelper(directory, { ...request, requestHash: 'b'.repeat(64) }), /immutable/);
});

test('every lost effect reply retains its durable phase and replays only that boundary onward', { skip: !supported }, async t => {
  for (const [index, name] of names.entries()) {
    const { directory } = await privateControlFixture(t), request = intent(), calls: string[] = [];
    const helper = await openReplacementHelper(directory, request);
    await assert.rejects(helper.run(driver(calls, name)), /uncertain/);
    const phase = helper.read().phase; await helper.close();
    const resumed = await openReplacementHelper(directory, request);
    try {
      assert.equal(resumed.read().phase, phase);
      await resumed.run(driver(calls));
      assert.deepEqual(calls, [...names.slice(0, index + 1), ...names.slice(index)]);
    } finally { await resumed.close(); }
  }
});

test('close waits for effects and rejects new runs without releasing helper ownership', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t), request = intent();
  const helper = await openReplacementHelper(directory, request);
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const operation = helper.run({ ...driver([]), drain: () => barrier });
  const closing = helper.close(); assert.equal(helper.close(), closing);
  await assert.rejects(helper.run(driver([])), /closing/);
  try { await assert.rejects(openReplacementHelper(directory, request)); }
  finally { release(); await operation; await closing; }
  await assert.rejects(helper.run(driver([])), /closing/);
});
