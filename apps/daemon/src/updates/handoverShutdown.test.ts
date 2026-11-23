import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { DaemonLease } from '../daemonLease.js';
import { createHandoverShutdown } from './handoverShutdown.js';
import { startHandoverControl, requestHandoverControl, waitForHandover } from './handoverControl.js';
import { readHandoverControl } from './handoverDiscovery.js';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';
import { controlledReplacement } from './replacementControl.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(yes => { resolve = yes; });
  return { promise, resolve };
}

test('shutdown reserves cancellation, requires completed drain and commits only once', async () => {
  const drain = deferred(), id = randomUUID(); let stops = 0, cancellations = 0, errors = 0;
  const shutdown = createHandoverShutdown({ prepareHandover: () => drain.promise,
    async cancelHandover() { cancellations++; } }, async () => { stops++; throw Error('private failure'); }, () => { errors++; });
  const pending = shutdown.prepareShutdown(id); assert.equal(shutdown.prepareShutdown(id), pending);
  await assert.rejects(shutdown.prepareShutdown(randomUUID()), /Another/);
  await assert.rejects(shutdown.cancelHandover(id), /shutdown owns/);
  assert.throws(() => shutdown.commitShutdown(id), /not prepared/);
  drain.resolve(); await pending;
  assert.throws(() => shutdown.commitShutdown(randomUUID()), /not prepared/);
  shutdown.commitShutdown(id); shutdown.commitShutdown(id); await nextTurn();
  assert.equal(stops, 1); assert.equal(errors, 1); assert.equal(cancellations, 0);
  await assert.rejects(shutdown.cancelHandover(id), /shutdown owns/);
});

test('failed preparation needs explicit cancellation before another shutdown request', async () => {
  let fail = true, stops = 0; const id = randomUUID(), old = randomUUID();
  const shutdown = createHandoverShutdown({ async prepareHandover() { if (fail) throw Error('drain failed'); },
    async cancelHandover(owner) { assert.ok(owner === id || owner === old); } }, async () => { stops++; }, () => {});
  await assert.rejects(shutdown.prepareShutdown(id), /drain failed/);
  assert.throws(() => shutdown.commitShutdown(id), /not prepared/);
  await assert.rejects(shutdown.prepareShutdown(randomUUID()), /Another/);
  await shutdown.cancelHandover(old); // Replay of an earlier cancellation is not this owner's cancellation.
  await assert.rejects(shutdown.prepareShutdown(randomUUID()), /Another/);
  await shutdown.cancelHandover(id); fail = false;
  const next = randomUUID(); await shutdown.prepareShutdown(next); shutdown.commitShutdown(next); await nextTurn();
  assert.equal(stops, 1);
});

test('transport rejects unsupported shutdown and unauthorized credentials without stopping', async t => {
  let prepares = 0;
  const control = await startHandoverControl({ async prepareHandover() { prepares++; }, async cancelHandover() {} });
  t.after(() => control.close());
  assert.equal((await requestHandoverControl(control.descriptor, 'shutdown', randomUUID())).state, 'failed');
  await assert.rejects(requestHandoverControl({ ...control.descriptor, key: '0'.repeat(64) }, 'shutdown', randomUUID()), /Unverified/);
  assert.equal(prepares, 0);
});

test('authenticated shutdown waits for drain and a ready reply, with no implicit cancellation on timeout', async t => {
  const drain = deferred(), stopped = deferred(), id = randomUUID(); let stops = 0;
  const shutdown = createHandoverShutdown({ prepareHandover: () => drain.promise, async cancelHandover() {} }, async () => { stops++; stopped.resolve(); }, () => {});
  const control = await startHandoverControl(shutdown); t.after(() => control.close());
  assert.equal((await requestHandoverControl(control.descriptor, 'shutdown', id)).state, 'pending');
  await assert.rejects(waitForHandover(control.descriptor, 'shutdown', id, 30), /deadline|timed out/);
  assert.equal((await requestHandoverControl(control.descriptor, 'cancel', id)).state, 'failed');
  drain.resolve(); await nextTurn(); assert.equal(stops, 0);
  await waitForHandover(control.descriptor, 'shutdown', id); await stopped.promise;
  assert.equal(stops, 1);
  await waitForHandover(control.descriptor, 'shutdown', id); assert.equal(stops, 1);
});

test('separate supervisor exits cleanly after authenticated shutdown and releases ownership', {
  skip: process.platform !== 'darwin' && process.platform !== 'win32', timeout: 60_000,
}, async t => {
  const { directory } = await privateControlFixture(t), id = randomUUID();
  const leaseDirectory = join(dirname(directory), 'supervisor-owner');
  const child = fork(fileURLToPath(new URL('./__fixtures__/shutdownSupervisor.ts', import.meta.url)), [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let errors = ''; child.stderr!.on('data', chunk => { errors += chunk; });
  const exited = new Promise<{ code: number | null; signal: string | null }>(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject); child.once('exit', () => reject(Error(`Supervisor exited early: ${errors}`)));
      child.once('message', value => (value as { ready?: boolean }).ready ? resolve() : reject(Error('Supervisor not ready')));
      child.send({ directory });
    });
    const descriptor = await readHandoverControl(directory);
    assert.equal((await requestHandoverControl(descriptor, 'shutdown', id)).state, 'pending');
    assert.throws(() => new DaemonLease(leaseDirectory), /already running/);
    assert.equal(child.exitCode, null);
    assert.equal((await requestHandoverControl(descriptor, 'cancel', id)).state, 'failed');
    child.send({ release: true });
    let registered: 'previous' | 'absent' = 'previous';
    const control = controlledReplacement(directory, {
      async inspect() { return registered; },
      async assertStopped() {
        assert.equal(child.exitCode, 0);
        const lease = new DaemonLease(leaseDirectory); lease.close();
      },
      async detach(expected) {
        assert.equal(expected, registered); assert.equal(child.exitCode, 0);
        registered = 'absent';
      },
      async start() { assert.fail('unexpected start'); },
      async replace() { assert.fail('unexpected replace'); },
      async restore() { assert.fail('unexpected restore'); },
    });
    await control.forward.detach(id);
    assert.equal(registered, 'absent');
    assert.deepEqual(await exited, { code: 0, signal: null });
    const lease = new DaemonLease(leaseDirectory); lease.close();
    assert.equal(await readFile(join(dirname(directory), 'handover-owner'), 'utf8'), id);
    await assert.rejects(readHandoverControl(directory), /ENOENT/);
  } finally { child.kill('SIGKILL'); await exited; }
});
