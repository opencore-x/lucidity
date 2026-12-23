import assert from 'node:assert/strict';
import test from 'node:test';
import { DaemonLifecycle } from './daemonLifecycle.js';

test('records restart milestones and separates intended death from a failed replacement', () => {
  let now = 100;
  const lifecycle = new DaemonLifecycle(() => now++);
  const initial = lifecycle.boot('initial');
  lifecycle.record({ stage: 'spawn' }, initial);
  lifecycle.record({ stage: 'entry', childMs: 12 }, initial);
  lifecycle.record({ stage: 'hello' });
  lifecycle.stopRequested('SIGKILL');
  lifecycle.exited(initial, null, 'SIGKILL');
  assert.doesNotThrow(() => lifecycle.check());

  const replacement = lifecycle.boot('mobile-crash');
  lifecycle.record({ stage: 'spawn' }, replacement);
  lifecycle.exited(replacement, 1, null);
  assert.throws(() => lifecycle.check(), /generation 2 exited unexpectedly \(1\)/);
  const { points } = lifecycle.snapshot();
  assert.deepEqual(points.filter(point => point.stage === 'exit').map(point => [point.generation, point.expected]),
    [[initial, true], [replacement, false]]);
  assert.deepEqual(points.filter(point => point.stage === 'fork').map(point => point.reason), ['initial', 'mobile-crash']);
});

test('bounds repeated presence observations without suppressing process errors', () => {
  const lifecycle = new DaemonLifecycle(() => 0, 3);
  const generation = lifecycle.boot('initial');
  const presence = { stage: 'presence', peer: 'sender', runtime: false } as const;
  lifecycle.record(presence);
  lifecycle.record(presence);
  lifecycle.record({ ...presence, runtime: true });
  lifecycle.error(generation, 'ENOENT');
  assert.throws(() => lifecycle.check(), /generation 1 reported a process error \(ENOENT\)/);
  assert.deepEqual(lifecycle.snapshot().points.map(point => point.stage), ['fork', 'presence', 'presence']);
  assert.equal(lifecycle.snapshot().omitted, 1);
});

test('requires the requested termination mode even during an intentional stop', () => {
  const lifecycle = new DaemonLifecycle(() => 0);
  const generation = lifecycle.boot('initial');
  lifecycle.stopRequested(null);
  lifecycle.exited(generation, null, 'SIGKILL');
  assert.throws(() => lifecycle.check(), /exited unexpectedly \(SIGKILL\)/);
});
