import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { link, lstat, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DaemonLease } from '../daemonLease.js';
import { UpdateJournal } from './journal.js';
import { stoppedOwnership } from './stoppedOwnership.js';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';

const supported = process.platform === 'darwin' || process.platform === 'win32';
const bootstrap = { version: '1.0.0', stateEpoch: 1, channel: 'stable' as const };
async function fixture(t: TestContext) {
  const { parent: directory } = await privateControlFixture(t, 'lucidity-stopped-');
  const journalDirectory = join(directory, 'journal'), supervisorOwner = join(journalDirectory, 'owner');
  const daemonDirectory = join(directory, 'daemon');
  new UpdateJournal(journalDirectory, bootstrap).close();
  new DaemonLease(daemonDirectory).close();
  return { directory, journalDirectory, supervisorOwner, daemonDirectory, async assertProcessesExited() {} };
}
function free(...directories: string[]) {
  for (const directory of directories) new DaemonLease(directory, { existingOnly: true }).close();
}
function held(...directories: string[]) {
  for (const directory of directories)
    assert.throws(() => new DaemonLease(directory, { existingOnly: true }), /already running/);
}

test('stopped guard holds both real leases across async work without changing journal or permissions', { skip: !supported }, async t => {
  const f = await fixture(t);
  const journalPath = join(f.journalDirectory, 'updates.sqlite');
  const before = await readFile(journalPath);
  const mode = (await lstat(join(f.daemonDirectory, 'daemon-owner.sqlite'))).mode;
  let proofs = 0;
  const guard = await stoppedOwnership({ ...f, async assertProcessesExited() {
    proofs++; held(f.supervisorOwner, f.daemonDirectory);
  } });
  assert.equal(await guard(async () => {
    await new Promise<void>(resolve => setImmediate(resolve));
    held(f.supervisorOwner, f.daemonDirectory); return 42;
  }), 42);
  assert.equal(proofs, 1);
  free(f.supervisorOwner, f.daemonDirectory);
  assert.deepEqual(await readFile(journalPath), before);
  assert.equal((await lstat(join(f.daemonDirectory, 'daemon-owner.sqlite'))).mode, mode);
});

test('either live owner prevents mutation and partial acquisition releases the supervisor lease', { skip: !supported }, async t => {
  const f = await fixture(t);
  let proofs = 0;
  const guard = await stoppedOwnership({ ...f, async assertProcessesExited() { proofs++; } });
  const supervisor = new UpdateJournal(f.journalDirectory, bootstrap);
  try { await assert.rejects(guard(async () => assert.fail('must not mutate')), /already running/); }
  finally { supervisor.close(); }
  const daemon = new DaemonLease(f.daemonDirectory);
  try {
    await assert.rejects(guard(async () => assert.fail('must not mutate')), /already running/);
    free(f.supervisorOwner);
  } finally { daemon.close(); }
  assert.equal(proofs, 0);
  free(f.supervisorOwner, f.daemonDirectory);
});

test('proof and mutation failures release both leases and each retry requires fresh exit proof', { skip: !supported }, async t => {
  const f = await fixture(t);
  let proofs = 0;
  const guard = await stoppedOwnership({ ...f, async assertProcessesExited() {
    if (++proofs === 1) throw Error('child still alive');
  } });
  await assert.rejects(guard(async () => assert.fail('must not mutate')), /child still alive/);
  free(f.supervisorOwner, f.daemonDirectory);
  await assert.rejects(guard(async () => { throw Error('registration failed'); }), /registration failed/);
  free(f.supervisorOwner, f.daemonDirectory);
  await guard(async () => {});
  assert.equal(proofs, 3);
});

test('missing, aliased and replaced ownership files fail closed without repairing the installation', { skip: !supported }, async t => {
  const f = await fixture(t);
  await assert.rejects(stoppedOwnership({ ...f, daemonDirectory: f.supervisorOwner }), /must be distinct/);
  const missing = join(f.directory, 'missing');
  await assert.rejects(stoppedOwnership({ ...f, daemonDirectory: missing }), /ENOENT/);
  await assert.rejects(lstat(missing), /ENOENT/);
  const guard = await stoppedOwnership(f);
  const path = join(f.daemonDirectory, 'daemon-owner.sqlite');
  await rename(path, `${path}.old`);
  await assert.rejects(guard(async () => assert.fail('must not mutate')), /ENOENT/);
  await assert.rejects(lstat(path), /ENOENT/);
  new DaemonLease(f.daemonDirectory).close();
  await assert.rejects(guard(async () => assert.fail('must not mutate')), /paths changed/);
  free(f.supervisorOwner, f.daemonDirectory);
});

test('overlapping guarded operations cannot both acquire ownership', { skip: !supported }, async t => {
  const f = await fixture(t);
  const guard = await stoppedOwnership(f);
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const first = guard(async () => { entered(); await barrier; });
  try {
    await Promise.race([ready, first]);
    await assert.rejects(guard(async () => assert.fail('must not overlap')), /already running/);
  } finally { release(); await first; }
  free(f.supervisorOwner, f.daemonDirectory);
});

test('hard-linked ownership files cannot authorize mutation', { skip: !supported }, async t => {
  const f = await fixture(t);
  const guard = await stoppedOwnership(f);
  const path = join(f.daemonDirectory, 'daemon-owner.sqlite');
  await link(path, `${path}.alias`);
  await assert.rejects(guard(async () => assert.fail('must not mutate')), /link count/);
  free(f.supervisorOwner);
});

test('a real child releasing its locks is insufficient until its process exits', { skip: !supported, timeout: 60_000 }, async t => {
  const f = await fixture(t);
  const entry = join(f.directory, 'owner.cjs');
  await writeFile(entry, `const { DatabaseSync } = require('node:sqlite');
const locks = ${JSON.stringify([join(f.supervisorOwner, 'daemon-owner.sqlite'), join(f.daemonDirectory, 'daemon-owner.sqlite')])}.map(path => {
  const db = new DatabaseSync(path); db.exec('BEGIN EXCLUSIVE;'); return db;
});
process.on('message', message => {
  if (message === 'release') { locks.forEach(db => db.close()); process.send('released'); }
  if (message === 'exit') process.exit(0);
}); process.send('ready');`);
  const child = spawn(process.execPath, [entry], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  const closed = once(child, 'close');
  const nextMessage = () => Promise.race([
    once(child, 'message'), closed.then(() => { throw Error('ownership child exited early'); }),
  ]);
  try {
    assert.equal((await nextMessage())[0], 'ready');
    const guard = await stoppedOwnership({ ...f, async assertProcessesExited() {
      if (child.exitCode === null) throw Error('child still alive');
    } });
    await assert.rejects(guard(async () => assert.fail('must not mutate')), /already running/);
    const released = nextMessage(); child.send('release'); await released;
    await assert.rejects(guard(async () => assert.fail('must not mutate')), /child still alive/);
    free(f.supervisorOwner, f.daemonDirectory);
    child.send('exit'); await closed;
    assert.equal(child.exitCode, 0);
    await guard(async () => held(f.supervisorOwner, f.daemonDirectory));
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
});
