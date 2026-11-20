import test from 'node:test';
import assert from 'node:assert/strict';
import { RecoveryRead } from './recoveryRead';

test('recovery reads back off, wait while disconnected, and stop after confirmation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let online = true, confirmed = false, reads = 0;
  const recovery = new RecoveryRead(async () => { reads++; return confirmed; }, () => online, 100);
  await recovery.check(); assert.equal(reads, 1);
  t.mock.timers.tick(99); assert.equal(reads, 1);
  t.mock.timers.tick(1); await Promise.resolve(); assert.equal(reads, 2);
  online = false;
  t.mock.timers.tick(10_000); await Promise.resolve(); assert.equal(reads, 2);
  online = true; confirmed = true;
  recovery.resume(); await Promise.resolve(); assert.equal(reads, 3);
  t.mock.timers.tick(60_000); await Promise.resolve(); assert.equal(reads, 3);
});

test('closing during a recovery read prevents overlapping probes and late retries', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let finish!: (value: boolean) => void, reads = 0;
  const recovery = new RecoveryRead(() => { reads++; return new Promise(resolve => { finish = resolve; }); }, () => true, 100);
  const pending = recovery.check();
  await recovery.check(); recovery.resume(); assert.equal(reads, 1);
  recovery.close(); finish(false); await pending;
  t.mock.timers.tick(60_000); await recovery.check();
  assert.equal(reads, 1);
});
