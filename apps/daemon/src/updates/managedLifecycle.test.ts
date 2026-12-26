import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManagedDaemonLifecycle, watchManagedPairing } from './managedLifecycle.js';
import type { attachUpdateControl } from './processControl.js';

function fixture() {
  let commands!: Parameters<typeof attachUpdateControl>[0];
  const events: string[] = [];
  const lifecycle = new ManagedDaemonLifecycle('0.10.0', (options) => {
    commands = options;
    return { announceReady: () => { events.push('ready'); }, dispose: () => { events.push('disposed'); } };
  });
  return { lifecycle, commands, events };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test('startup waits for initialization and current relay readiness, then explicit resume', async () => {
  const { lifecycle, commands, events } = fixture();
  assert.equal(lifecycle.admission.accepting, false);
  lifecycle.relayChanged(true);
  assert.deepEqual(events, []);
  assert.throws(() => commands.resume(), /readiness/);
  lifecycle.relayChanged(false);
  lifecycle.initialize(async () => {});
  assert.deepEqual(events, []);
  lifecycle.relayChanged(true);
  lifecycle.relayChanged(true);
  assert.deepEqual(events, ['ready']);
  assert.equal(lifecycle.admission.accepting, false);
  lifecycle.relayChanged(false);
  assert.throws(() => commands.resume(), /readiness/);
  lifecycle.relayChanged(true);
  commands.resume();
  assert.equal(lifecycle.admission.accepting, true);
  await lifecycle.shutdown();
});

test('shutdown during startup waits for resource registration and never admits work', async () => {
  const { lifecycle, commands, events } = fixture();
  let cleaned = false;
  const shutdown = commands.shutdown();
  lifecycle.relayChanged(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events, []);
  lifecycle.initialize(async () => { cleaned = true; });
  assert.throws(() => commands.resume(), /readiness/);
  await shutdown;
  assert.equal(cleaned, true);
  assert.equal(lifecycle.admission.accepting, false);
  assert.deepEqual(events, ['disposed']);
});

test('managed shutdown drains nested work before closing stores exactly once', async () => {
  const { lifecycle, commands, events } = fixture();
  let cleanups = 0;
  lifecycle.initialize(async () => { cleanups++; });
  lifecycle.relayChanged(true);
  commands.resume();
  const finish = deferred();
  const work = lifecycle.admission.run(async () => {
    await finish.promise;
    await lifecycle.admission.run(async () => { events.push('nested-complete'); });
  });
  const stopping = lifecycle.shutdown();
  assert.equal(lifecycle.shutdown(), stopping);
  assert.equal(lifecycle.shutdownSignal.aborted, true);
  assert.equal(lifecycle.admission.accepting, false);
  assert.equal(cleanups, 0);
  finish.resolve();
  await Promise.all([work, stopping]);
  assert.equal(cleanups, 1);
  assert.deepEqual(events, ['ready', 'nested-complete', 'disposed']);
});

test('cleanup failure stays visible and does not repeat cleanup or reopen admission', async () => {
  const { lifecycle, commands } = fixture();
  let attempts = 0;
  lifecycle.initialize(async () => { attempts++; throw new Error('store close failed'); });
  lifecycle.relayChanged(true);
  await assert.rejects(lifecycle.shutdown(), /store close failed/);
  await assert.rejects(lifecycle.shutdown(), /store close failed/);
  assert.equal(attempts, 1);
  assert.throws(() => commands.resume(), /readiness/);
});

test('managed re-pair closes admission when the saved key changes and waits for active work', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-managed-repair-'));
  const path = join(directory, 'config.json');
  const replacement = join(directory, 'next.json');
  const { lifecycle, commands } = fixture();
  const workDone = deferred();
  const reconnect = deferred();
  const credentials = { apiKey: 'luc_old', apiUrl: 'https://setup.example' };
  await writeFile(path, JSON.stringify({ ...credentials, scheduledWork: true }));
  let cleaned = false;
  lifecycle.initialize(async () => { cleaned = true; });
  lifecycle.relayChanged(true);
  commands.resume();
  const work = lifecycle.admission.run(() => workDone.promise);
  const dispose = watchManagedPairing(path, credentials, () => {
    void lifecycle.shutdown();
    reconnect.resolve();
  }, 10);
  t.after(async () => { dispose(); await rm(directory, { recursive: true, force: true }); });
  assert.equal(lifecycle.admission.accepting, true);
  await writeFile(replacement, JSON.stringify({ ...credentials, apiKey: `luc_pc_${'1'.repeat(64)}` }));
  await rename(replacement, path);
  const timeout = setTimeout(reconnect.resolve, 2000);
  try { await reconnect.promise; } finally { clearTimeout(timeout); }
  assert.equal(lifecycle.admission.accepting, false);
  assert.equal(cleaned, false);
  workDone.resolve();
  await Promise.all([work, lifecycle.shutdown()]);
  assert.equal(cleaned, true);
});
