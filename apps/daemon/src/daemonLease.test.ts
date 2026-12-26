import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DaemonLease } from './daemonLease.js';

test('existing-only acquisition neither provisions a missing lease nor changes its permissions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-owner-existing-'));
  const path = join(dir, 'daemon-owner.sqlite');
  try {
    assert.throws(() => new DaemonLease(join(dir, 'missing'), { existingOnly: true }), /ENOENT/);
    assert.equal(existsSync(join(dir, 'missing')), false);
    assert.throws(() => new DaemonLease(dir, { existingOnly: true }), /ENOENT/);
    assert.equal(existsSync(path), false);
    new DaemonLease(dir).close();
    if (process.platform !== 'win32') chmodSync(path, 0o640);
    const before = lstatSync(path);
    new DaemonLease(dir, { existingOnly: true }).close();
    const after = lstatSync(path);
    assert.equal(after.mode, before.mode);
    assert.equal(after.ino, before.ino);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('only one daemon owns a configuration, independent of chat port or working directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-owner-'));
  const first = new DaemonLease(dir);
  try {
    assert.throws(() => new DaemonLease(dir), /already running/);
    const independent = new DaemonLease(join(dir, 'isolated'));
    independent.close();
    first.close();
    const next = new DaemonLease(dir);
    assert.notEqual(next.owner.epoch, first.owner.epoch);
    next.close();
  } finally { first.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('an abrupt owner exit releases the lock without stale PID files or manual deletion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-owner-crash-'));
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { DaemonLease } from ${JSON.stringify(new URL('./daemonLease.ts', import.meta.url).href)};
    // Used in the timer, or garbage collection can close the database and drop the lock.
    const lease = new DaemonLease(${JSON.stringify(dir)});
    setInterval(() => lease.owner, 1000);
    process.stdout.write('ready');
  `], { stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  try {
    const ready = await Promise.race([
      once(child.stdout, 'data').then(([chunk]) => String(chunk)),
      closed.then(() => { throw new Error('Lock fixture exited before acquiring ownership.'); }),
    ]);
    assert.equal(ready, 'ready');
    assert.throws(() => new DaemonLease(dir), /already running/);
    child.kill('SIGKILL');
    await closed;
    const recovered = new DaemonLease(dir);
    recovered.close();
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
    rmSync(dir, { recursive: true, force: true });
  }
});
