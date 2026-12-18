import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { WorkAdmission } from './admission.js';
import { ControlReplySchema } from './processControl.js';
import { ProcessRuntimeHost } from './processHost.js';
import { DaemonLease } from '../daemonLease.js';
import { UpdateJournal } from './journal.js';
// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';

test('admission closes synchronously and drains successes and failures without cancelling them', async () => {
  const gate = new WorkAdmission();
  assert.throws(() => gate.enter(), /paused/);
  gate.resume();
  const finish = gate.enter();
  const rejected = gate.run(async () => { throw new Error('work failed'); });
  let drained = false;
  const pause = gate.pause().then(() => { drained = true; });
  assert.equal(gate.accepting, false);
  await assert.rejects(rejected, /work failed/);
  assert.equal(drained, false);
  assert.throws(() => gate.enter(), /paused/);
  finish(); finish();
  await pause;
  assert.equal(gate.activeCount, 0);
  gate.resume();
  assert.equal(await gate.run(async () => 42), 42);
});

// A forked tsx child can take several seconds to boot on a busy machine. Tests that
// expect a timer to expire pass their own shorter one.
const CHILD_STEP_MS = 30_000;

async function fixture(run: (host: ProcessRuntimeHost, trace: () => { event: string; pid: number }[], directory: string) => Promise<void>, env: NodeJS.ProcessEnv = {}, timeouts = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-managed-process-'));
  const config = join(directory, 'config');
  const tracePath = join(directory, 'trace');
  const trace = () => existsSync(tracePath) ? readFileSync(tracePath, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const journal = new UpdateJournal(join(directory, 'journal'), { version: '0.10.0', stateEpoch: 1, channel: 'stable' });
  const host = new ProcessRuntimeHost({
    launchJournal: journal,
    resolveRuntime: async (version) => ({ entry: fileURLToPath(new URL(env['TEST_MANAGED_STARTUP'] ? './__fixtures__/managedStartup.ts' : './__fixtures__/managedDaemon.ts', import.meta.url)), cwd: env['TEST_BAD_CWD'] ? join(directory, 'absent') : directory,
      env: { TEST_TRACE: tracePath, TEST_CONFIG: config, TEST_VERSION: version, ...env } }),
    assertStopped: () => { const lease = new DaemonLease(config); lease.close(); },
    execArgv: ['--import', import.meta.resolve('tsx')],
    startupTimeoutMs: CHILD_STEP_MS, commandTimeoutMs: CHILD_STEP_MS, drainTimeoutMs: CHILD_STEP_MS, ...timeouts,
  });
  try { await run(host, trace, directory); }
  finally {
    // Only test-owned PIDs from this isolated fixture. No production process is touched.
    for (const pid of new Set<number>(trace().map((event) => event.pid))) {
      try { process.kill(pid, 'SIGKILL'); } catch {}
    }
    await host.stop().catch(() => {});
    journal.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

test('real child starts paused, drains active work, and exits before the lock becomes available', () => fixture(async (host, trace) => {
  await host.start('0.10.0');
  assert.deepEqual(trace().map((item) => item.event), ['started_paused', 'relay_ready']);
  await host.resume();
  await assert.rejects(host.stop(), /undrained/);
  await host.quiesce();
  assert.deepEqual(trace().map((item) => item.event).slice(-3), ['work_started', 'pause', 'work_finished']);
  await host.stop();
  assert.equal(trace().at(-1)?.event, 'shutdown');
}, { TEST_WORK_MS: '150' }));

test('a timed-out drain resumes the same process without killing active work', () => fixture(async (host, trace) => {
  await host.start('0.10.0');
  await host.resume();
  await assert.rejects(host.quiesce(), /timed out/);
  await host.resume();
  assert.equal(new Set(trace().map((item) => item.pid)).size, 1);
  assert.equal(trace().some((item) => item.event === 'shutdown'), false);
  await new Promise((resolve) => setTimeout(resolve, 250));
  await host.quiesce();
  await host.stop();
}, { TEST_WORK_MS: '150' }, { drainTimeoutMs: 40 }));

test('a slow cold start can finish registering after the first minute', { timeout: 15_000 }, t =>
  fixture(async (host, trace) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const starting = host.start('0.16.0');
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(host.hasProcess);
    t.mock.timers.tick(80_000);
    assert.equal(host.ready, false);
    await starting;
    t.mock.timers.reset();
    assert.equal(host.ready, true);
    assert.deepEqual(trace().map(item => item.event), ['started_paused', 'initialized']);
    await host.stop();
  }, { TEST_MANAGED_STARTUP: '1' }, { startupTimeoutMs: undefined }));

test('startup and relay failures never open admission', async () => {
  for (const mode of ['fail_start', 'fail_relay', 'wrong_version']) await fixture(async (host, trace) => {
    await assert.rejects(host.start('0.10.0'), /exited|timed out/);
    assert.equal(trace().some((item) => item.event === 'resume'), false);
    await host.stop();
  }, { TEST_MODE: mode }, { startupTimeoutMs: 1_500 });
});

test('shutdown acknowledgement is not process-death proof', () => fixture(async (host, trace) => {
  await host.start('0.10.0');
  await assert.rejects(host.stop(), /did not exit/);
  assert.equal(trace().at(-1)?.event, 'shutdown');
  await assert.rejects(host.start('0.11.0'), /not exited/);
}, { TEST_MODE: 'hold_shutdown' }, { commandTimeoutMs: 100 }));

test('IPC loss observes real process exit without waiting for stream close or affecting its replacement', () => fixture(async (host, trace) => {
  await host.start('0.10.0');
  await host.resume();
  const child = (host as unknown as { child: ChildProcess }).child;
  const exited = new Promise<number | null>(resolve => child.once('exit', resolve));
  child.disconnect();
  assert.equal(await exited, 0);
  assert.equal(host.hasProcess, false);
  assert.deepEqual(trace().map(event => event.event).slice(-3), ['pause', 'work_finished', 'shutdown']);
  await host.stop(); // Still verifies that the daemon ownership lock is free.
  await host.start('0.11.0');
  child.emit('close', 0, null); // A retired child's later close cannot clear the new one.
  child.emit('error', new Error('Late retired IPC error'));
  assert.equal(host.hasProcess, true);
  assert.equal(host.ready, true);
  await host.stop();
}, { TEST_WORK_MS: '150' }));

test('spawn failure still settles process ownership through close when exit never fires', () => fixture(async host => {
  await assert.rejects(host.start('0.10.0'), /ENOENT|spawn/);
  await host.stop();
  assert.equal(host.hasProcess, false);
}, { TEST_BAD_CWD: '1' }));

test('an orphan holding the daemon lock prevents a replacement launch', () => fixture(async (host, trace, directory) => {
  const other = new DaemonLease(join(directory, 'config'));
  try { await assert.rejects(host.start('0.10.0'), /already running/); assert.deepEqual(trace(), []); }
  finally { other.close(); }
}));

test('concurrent launch attempts cannot start two children', () => fixture(async (host, trace) => {
  const starting = host.start('0.10.0');
  await assert.rejects(host.start('0.11.0'), /in progress/);
  await starting;
  assert.equal(trace().filter((event) => event.event === 'started_paused').length, 1);
  await host.stop();
}));

test('supervisor death closes admission and lets the orphan finish active work before exit', () => fixture(async (host, trace, directory) => {
  const release = join(directory, 'finish-active-work');
  const child = fork(fileURLToPath(new URL('./__fixtures__/crashingSupervisor.ts', import.meta.url)), [], {
    cwd: directory, execArgv: ['--import', import.meta.resolve('tsx')], stdio: 'ignore',
    env: { ...process.env, TEST_CONFIG: join(directory, 'config'), TEST_TRACE: join(directory, 'trace'), TEST_VERSION: '0.10.0', TEST_WORK_MS: '600', TEST_WORK_RELEASE: release },
  });
  const exit = await new Promise<number | null>((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
  assert.equal(exit, 77);
  // Parent death is not proof of daemon death: its work and ownership are still alive.
  try { await assert.rejects(host.start('0.10.0'), /already running/); }
  catch (error) { throw new Error(`Orphan ownership trace: ${JSON.stringify(trace())}`, { cause: error }); }
  // Parent exit can reach this process before the child observes IPC closure.
  // Hold the work until the orphan has actually closed admission.
  const pauseDeadline = Date.now() + CHILD_STEP_MS;
  while (!trace().some(event => event.event === 'pause') && Date.now() < pauseDeadline)
    await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(trace().some(event => event.event === 'pause'), 'orphan must pause after parent loss');
  assert.equal(trace().some(event => event.event === 'work_finished'), false);
  writeFileSync(release, 'finish');
  const deadline = Date.now() + CHILD_STEP_MS;
  while (!trace().some((event) => event.event === 'shutdown') && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(trace().map((event) => event.event).slice(-3), ['pause', 'work_finished', 'shutdown']);
  await host.stop();
}));

test('managed lifecycle waits for initialization and drains before releasing the real lock', () => fixture(async (host, trace) => {
  await host.start('0.10.0');
  assert.deepEqual(trace().map((event) => event.event), ['started_paused', 'initialized']);
  await host.resume();
  await host.quiesce();
  await host.stop();
  assert.deepEqual(trace().map((event) => event.event), ['started_paused', 'initialized', 'resumed', 'work_started', 'work_finished', 'shutdown']);
}, { TEST_MANAGED_STARTUP: '1' }));

test('readiness timeout during initialization shuts down without admitting work', () => fixture(async (host, trace) => {
  await assert.rejects(host.start('0.10.0'), /timed out/);
  await host.stop();
  assert.deepEqual(trace().map((event) => event.event), ['started_paused', 'initialized', 'shutdown']);
}, { TEST_MANAGED_STARTUP: '1', TEST_INITIALIZE_MS: '1600' }, { startupTimeoutMs: 1200 }));

test('parent disconnect during managed startup waits for initialization and closes the lease', () => fixture(async (host, trace, directory) => {
  const child = fork(fileURLToPath(new URL('./__fixtures__/managedStartup.ts', import.meta.url)), [], {
    cwd: directory, execArgv: ['--import', import.meta.resolve('tsx')], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: { ...process.env, LUCIDITY_SUPERVISOR_TOKEN: '31ad44cd-499c-4cff-a2ad-7eb6b8d55c19', TEST_CONFIG: join(directory, 'config'), TEST_TRACE: join(directory, 'trace'), TEST_VERSION: '0.10.0', TEST_INITIALIZE_MS: '500' },
  });
  const exited = new Promise<number | null>((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
  try {
    const deadline = Date.now() + CHILD_STEP_MS;
    while (!trace().some((event) => event.event === 'started_paused') && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(trace().some((event) => event.event === 'started_paused'), true);
    child.disconnect();
    assert.equal(await exited, 0);
    assert.deepEqual(trace().map((event) => event.event), ['started_paused', 'initialized', 'shutdown']);
    await host.stop();
  } finally { if (child.exitCode === null) child.kill('SIGKILL'); }
}));

test('the supervisor validates unnormalized readiness from earlier daemons without losing late features', () => {
  const reply = { protocol: 1, token: randomUUID(), version: '0.16.0', event: 'ready', computerId: 'fixture-computer' };
  const features = [...Array.from({ length: 256 }, (_, i) => `future-${i}`), 'shell-commands', 'shell-receipts'];
  assert.deepEqual(ControlReplySchema.parse({ ...reply, features: ['future-0', ...features] }).features, features);
  assert.equal(ControlReplySchema.safeParse({ ...reply, features: [...features, 'x'.repeat(81)] }).success, false);
  assert.equal(ControlReplySchema.safeParse({ ...reply, features: Array(256).fill('x'.repeat(80)) }).success, false);
});

test('authenticated child readiness carries actual capability and computer identity only for the live process', () => fixture(async host => {
  assert.equal(host.capabilities, undefined);
  await host.start('0.10.0');
  assert.deepEqual(host.capabilities, { computerId: 'fixture-computer', features: ['shell-commands', 'shell-receipts'] });
  await host.stop();
  assert.equal(host.capabilities, undefined);
}, { TEST_CAPABILITIES: JSON.stringify(['shell-commands', 'shell-receipts']) }));

for (const evidence of [['shell-commands'], ['shell-commands', 'shell-receipts']]) {
  test(`legacy supervisor receives only verified Doctor evidence (${evidence.length} features)`, () => fixture(async host => {
    await host.start('0.16.0');
    assert.deepEqual(host.capabilities, { computerId: 'fixture-computer', features: evidence });
    await host.stop();
  }, { TEST_LEGACY_SUPERVISOR: '1', TEST_CAPABILITIES: JSON.stringify([
    ...Array.from({ length: 256 }, (_, i) => `future-${i}`), ...evidence,
  ]) }));
}

test('failed launch reservation never forks a daemon', () => fixture(async (host, trace, directory) => {
  const db = new DatabaseSync(join(directory, 'journal', 'updates.sqlite'));
  try {
    db.exec("CREATE TRIGGER fail_reserve BEFORE INSERT ON daemon_launch BEGIN SELECT RAISE(ABORT, 'receipt write failed'); END;");
    await assert.rejects(host.start('0.10.0'), /receipt write failed/);
    assert.equal(host.hasProcess, false);
    assert.deepEqual(trace(), []);
    db.exec('DROP TRIGGER fail_reserve');
    await host.start('0.10.0');
    await host.stop();
  } finally { db.close(); }
}));

test('failed PID recording retains the child until observed exit retires its reservation', () => fixture(async (host, trace, directory) => {
  const db = new DatabaseSync(join(directory, 'journal', 'updates.sqlite'));
  try {
    db.exec("CREATE TRIGGER fail_pid BEFORE UPDATE ON daemon_launch BEGIN SELECT RAISE(ABORT, 'PID write failed'); END;");
    await assert.rejects(host.start('0.10.0'), /PID write failed/);
    assert.equal(host.hasProcess, true);
    await assert.rejects(host.resume(), /not ready/);
    await assert.rejects(host.start('0.11.0'), /not exited/);
    assert.equal((db.prepare('SELECT pid FROM daemon_launch').get() as { pid: null }).pid, null);
    await host.stop();
    assert.equal(trace().some(item => item.event === 'resume'), false);
    assert.equal(db.prepare('SELECT pid FROM daemon_launch').get(), undefined);
  } finally { db.close(); }
}));

test('failed receipt retirement remains retryable after actual child exit', () => fixture(async (host, _trace, directory) => {
  const db = new DatabaseSync(join(directory, 'journal', 'updates.sqlite'));
  try {
    await host.start('0.10.0');
    db.exec("CREATE TRIGGER fail_retire BEFORE DELETE ON daemon_launch BEGIN SELECT RAISE(ABORT, 'retirement failed'); END;");
    await assert.rejects(host.stop(), /retirement failed/);
    assert.equal(host.hasProcess, false);
    assert.ok(db.prepare('SELECT pid FROM daemon_launch').get());
    await assert.rejects(host.start('0.11.0'), /retirement failed/);
    db.exec('DROP TRIGGER fail_retire');
    await host.stop();
    assert.equal(db.prepare('SELECT pid FROM daemon_launch').get(), undefined);
  } finally { db.close(); }
}));

test('synchronous fork failure retires the reservation without a process', () => fixture(async (host, trace) => {
  await assert.rejects(host.start('0.10.0'), /null bytes/);
  assert.equal(host.hasProcess, false);
  assert.deepEqual(trace(), []);
  await host.stop();
}, { TEST_INVALID_ENV: '\0' }));

test('a fresh supervisor refuses an orphan after its daemon lease is released', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-launch-recovery-'));
  const config = join(directory, 'config'), journalPath = join(directory, 'journal');
  const tracePath = join(directory, 'trace'), exitRelease = join(directory, 'allow-exit');
  const trace = (): { event: string; pid: number }[] => existsSync(tracePath)
    ? readFileSync(tracePath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  const child = fork(fileURLToPath(new URL('./__fixtures__/crashingSupervisor.ts', import.meta.url)), [], {
    cwd: directory, execArgv: ['--import', import.meta.resolve('tsx')], stdio: 'ignore',
    env: { ...process.env, TEST_CONFIG: config, TEST_JOURNAL: journalPath, TEST_TRACE: tracePath,
      TEST_VERSION: '0.10.0', TEST_EXIT_RELEASE: exitRelease },
  });
  let journal: UpdateJournal | undefined, host: ProcessRuntimeHost | undefined;
  try {
    assert.equal(await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); }), 77);
    const deadline = Date.now() + CHILD_STEP_MS;
    while (!trace().some(item => item.event === 'lease_released') && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(trace().some(item => item.event === 'lease_released'), true);
    // Both ownership locks are free, but the orphan is deliberately still alive.
    const lease = new DaemonLease(config); lease.close();
    journal = new UpdateJournal(journalPath, { version: '0.10.0', stateEpoch: 1, channel: 'stable' });
    host = new ProcessRuntimeHost({ launchJournal: journal,
      assertStopped: () => { const current = new DaemonLease(config); current.close(); },
      resolveRuntime: async () => { throw Error('Must not resolve a runtime before exit proof'); },
    });
    await assert.rejects(host.start('0.10.0'), /still exists/);
    await assert.rejects(host.stop(), /still exists/);
    writeFileSync(exitRelease, 'exit');
    const exited = Date.now() + CHILD_STEP_MS;
    while (true) {
      try { journal.assertChildExited(); break; }
      catch (error) {
        if (Date.now() >= exited || !(error instanceof Error) || !error.message.includes('still exists')) throw error;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    }
    await host.stop();
    await assert.rejects(host.start('0.10.0'), /Must not resolve/);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    for (const pid of new Set(trace().map(item => item.pid))) { try { process.kill(pid, 'SIGKILL'); } catch {} }
    await host?.stop().catch(() => {});
    journal?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
