import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DaemonLease } from './daemonLease.js';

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
    const lease = new DaemonLease(${JSON.stringify(dir)});
    process.stdout.write('ready');
    setInterval(() => {}, 1000);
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
