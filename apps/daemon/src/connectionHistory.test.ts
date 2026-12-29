import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ConnectionHistory,
  MAX_AGE_MS,
  MAX_EVENTS,
  connectionOutages,
  connectionHealth,
  summarizeConnection,
  type ConnectionEvent,
} from './connectionHistory.js';
import { RuntimeStore } from './runtimeStore.js';

const minute = 60_000;
const at = (minutes: number) => minutes * minute;
const causes = (events: ConnectionEvent[], to = at(200)) =>
  connectionOutages(events, to).map((outage) => outage.cause);
const up = (minutes: number): ConnectionEvent => ({ kind: 'up', at: at(minutes) });
const down = (minutes: number, code = 1006): ConnectionEvent => ({ kind: 'down', at: at(minutes), code });

test('Desktop health reports actual repeated drops, recovery and inactive observation', () => {
  const events: ConnectionEvent[] = [up(1), down(10), up(11), down(15), up(16),
    { kind: 'sleep', from: at(18), at: at(20) }];
  const health = connectionHealth(events, 'selected', at(20), true);
  assert.equal(health.unstableUntil, at(25));
  assert.equal(connectionHealth(events, 'selected', at(24), false).unstableUntil, at(25));
  assert.equal(health.history?.observedFrom, at(1));
  assert.deepEqual(health.history?.outages.map(item => [item.cause, item.drop]),
    [['unknown', true], ['unknown', true], ['sleep', false]]);
  assert.equal(connectionHealth(events, 'selected', at(26), false).unstableUntil, undefined);
  assert.equal(connectionHealth([], 'selected', at(20), true).history, undefined);
});

test('only an observed relay frame adds a connected checkpoint during long sessions', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-history-pong-'));
  const store = new RuntimeStore(join(directory, 'runtime.sqlite'));
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  let now = at(1);
  const history = new ConnectionHistory(store, () => now);
  history.up();
  now = at(62);
  history.beat();
  assert.equal(history.events().filter(event => event.kind === 'up').length, 1);
  history.relayObserved();
  history.relayObserved();
  assert.equal(history.events().filter(event => event.kind === 'up').length, 2);
});

test('restarts, server restarts and sleep are told apart from real drops', () => {
  assert.deepEqual(causes([up(1), down(10), up(12)]), ['drop']);
  assert.deepEqual(causes([up(1), down(10, 1012), up(11)]), ['server-restart']);
  assert.deepEqual(
    causes([up(1), { kind: 'stop', at: at(10) }, { kind: 'start', at: at(10.2) }, up(11)]),
    ['daemon-restart'],
  );
  assert.deepEqual(
    causes([up(1), down(60), { kind: 'sleep', from: at(20), at: at(59) }, up(60.5)]),
    ['sleep'],
  );
  // A nap the socket survived is not an outage at all.
  assert.deepEqual(causes([up(1), { kind: 'sleep', from: at(20), at: at(30) }]), []);
});

test('it says unknown when it cannot tell', () => {
  // The daemon died without saying so.
  assert.deepEqual(causes([up(1), { kind: 'gap', from: at(5), at: at(40) }, { kind: 'start', at: at(40) }, up(41)]), ['unknown']);
  // A restart that stayed offline far longer than a restart takes.
  assert.deepEqual(causes([up(1), { kind: 'stop', at: at(10) }, { kind: 'start', at: at(11) }, up(90)]), ['unknown']);
  // Asleep for part of a much longer outage.
  assert.deepEqual(causes([up(1), down(10), { kind: 'sleep', from: at(10), at: at(12) }, up(100)]), ['unknown']);
});

test('a summary counts only real drops and marks time it never saw', () => {
  const summary = summarizeConnection(
    [up(30), down(40), up(42), down(50, 1012), up(51), down(100)],
    at(0),
    at(110),
  );
  assert.equal(summary.drops, 2);
  assert.equal(summary.downSeconds, 12 * 60);
  assert.equal(summary.longestSeconds, 10 * 60);
  assert.equal(summary.serverRestarts, 1);
  assert.equal(summary.unknownSeconds, 30 * 60);
  assert.equal(summary.recordedFrom, new Date(at(30)).toISOString());
  assert.equal(summarizeConnection([], at(0), at(10)).unknownSeconds, 10 * 60);
  // Only the part of an outage inside the window is timed, and it was already counted before.
  const carried = summarizeConnection([up(1), down(5), up(15)], at(10), at(20));
  assert.deepEqual([carried.drops, carried.downSeconds], [0, 5 * 60]);
});

test('events are saved as they happen, survive a restart and stay bounded', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lucid-history-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const store = new RuntimeStore(join(directory, 'runtime.sqlite'));
  let now = at(1);
  const first = new ConnectionHistory(store, () => now);
  first.start();
  first.down(1006); // Never connected yet, so nothing was lost.
  first.up();
  now = at(2);
  first.beat();
  now = at(30);
  first.beat(); // Late: the computer was asleep.
  first.down(1006);
  first.down(1006); // A failed redial is the same outage.
  // Killed here without stop(), then started again.
  now = at(45);
  const second = new ConnectionHistory(store, () => now);
  second.start();
  assert.deepEqual(second.events().map((event) => event.kind), ['start', 'up', 'sleep', 'down', 'gap', 'start']);
  second.stop();
  now = at(46);
  const third = new ConnectionHistory(store, () => now);
  third.start();
  assert.equal(third.events().filter((event) => event.kind === 'gap').length, 1);
  third.stop();

  store.transaction(() => {
    for (let index = 0; index < MAX_EVENTS + 10; index++)
      store.set('connection-events', `bulk-${index}`, { id: `bulk-${index}`, event: { kind: 'up', at: now + index } });
  });
  now += MAX_AGE_MS / 2;
  const fourth = new ConnectionHistory(store, () => now);
  fourth.start();
  assert.ok(fourth.events().length <= MAX_EVENTS + 1);
  fourth.stop();
});
