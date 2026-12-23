import assert from 'node:assert/strict';
import test from 'node:test';
import { ConnectionSupervisor } from './connectionSupervisor.js';

test('coalesces simultaneous dial and retry signals and rejects a cancelled timer and retired epoch', () => {
  const callbacks: (() => void)[] = [];
  const supervisor = new ConnectionSupervisor(n => 500 * 2 ** n, (_ms, fire) => {
    callbacks.push(fire);
    return () => {};
  });
  const first = supervisor.begin()!;
  assert.equal(supervisor.begin(), undefined);
  assert.equal(supervisor.retryAfter(assert.fail), undefined);
  assert.ok(supervisor.opened(first));
  supervisor.retire();
  assert.equal(supervisor.retryAfter(assert.fail), 500);
  assert.equal(supervisor.retryAfter(assert.fail), undefined);
  assert.equal(supervisor.begin(), undefined);

  supervisor.cancelRetry();
  const second = supervisor.begin()!;
  assert.ok(second > first);
  callbacks[0]!();
  assert.equal(supervisor.current(first), false);
  assert.equal(supervisor.opened(first), false);
  assert.ok(supervisor.opened(second));
  supervisor.ready();
  supervisor.retire();

  let third: number | undefined;
  assert.equal(supervisor.retryAfter(() => { third = supervisor.begin(); }), 500);
  callbacks[1]!();
  assert.ok(third! > second);
  assert.ok(supervisor.current(third!));
});
