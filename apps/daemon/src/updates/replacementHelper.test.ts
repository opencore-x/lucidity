import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openReplacementHelper, type RollbackDriver, type ReplacementDriver } from './replacementHelper.js';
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

const rollbackNames = ['detach', 'restore', 'startPrevious', 'verifyPrevious', 'resumePrevious'] as const;
function rollbackDriver(calls: string[], fail?: string): RollbackDriver {
  return Object.fromEntries(rollbackNames.map(name => [name, async () => {
    calls.push(name); if (name === fail) throw Error('rollback reply lost');
  }])) as unknown as RollbackDriver;
}

test('rollback intent survives every lost reply and cannot revert to forward replacement', { skip: !supported }, async t => {
  for (const [index, name] of rollbackNames.entries()) {
    const { directory } = await privateControlFixture(t), request = intent(), calls: string[] = [];
    const helper = await openReplacementHelper(directory, request);
    await assert.rejects(helper.run(driver([], 'verify')), /uncertain/);
    await assert.rejects(helper.rollback(rollbackDriver(calls, name)), /reply lost/);
    await helper.close();
    const resumed = await openReplacementHelper(directory, request);
    try {
      await assert.rejects(resumed.run(driver([])), /rolling back/);
      await resumed.rollback(rollbackDriver(calls));
      assert.equal(resumed.read().phase, 'rolled_back');
      assert.deepEqual(calls, [...rollbackNames.slice(0, index + 1), ...rollbackNames.slice(index)]);
      await resumed.rollback(rollbackDriver(calls));
      assert.deepEqual(calls, [...rollbackNames.slice(0, index + 1), ...rollbackNames.slice(index)]);
    } finally { await resumed.close(); }
  }
});

test('uncertain or completed resume forbids rollback under a stale drain receipt', { skip: !supported }, async t => {
  const { directory } = await privateControlFixture(t), request = intent();
  const helper = await openReplacementHelper(directory, request);
  try {
    await assert.rejects(helper.run(driver([], 'resume')), /uncertain/);
    await assert.rejects(helper.rollback(rollbackDriver([])), /new handover/);
    await helper.run(driver([]));
    await assert.rejects(helper.rollback(rollbackDriver([])), /new handover/);
  } finally { await helper.close(); }
});

for (const rollback of [false, true]) test(`helper process death recovers ${rollback ? 'rollback' : 'replacement'} after effect before receipt`, { skip: !supported, timeout: 60_000 }, async t => {
  const { directory } = await privateControlFixture(t), request = intent();
  const child = fork(fileURLToPath(new URL('./__fixtures__/replacementWorker.ts', import.meta.url)), [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let errors = ''; child.stderr!.on('data', chunk => { errors += chunk; });
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', () => reject(Error(`Helper exited before effect: ${errors}`)));
      child.once('message', value => { if ((value as { effect?: boolean }).effect) resolve(); else reject(Error('Unexpected helper reply')); });
      child.send({ directory, intent: request, rollback });
    });
    child.kill('SIGKILL'); await exited;
    const helper = await openReplacementHelper(directory, request);
    try {
      assert.equal(helper.read().phase, rollback ? 'restoring' : 'replacing');
      assert.deepEqual(JSON.parse(await readFile(join(directory, 'effect.json'), 'utf8')), { id: request.id, rollback });
      const calls: string[] = [];
      if (rollback) { await helper.rollback(rollbackDriver(calls)); assert.deepEqual(calls, rollbackNames.slice(1)); }
      else { await helper.run(driver(calls)); assert.deepEqual(calls, names.slice(2)); }
    } finally { await helper.close(); }
  } finally { child.kill('SIGKILL'); await exited; }
});
