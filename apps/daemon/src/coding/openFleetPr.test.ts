import test from 'node:test';
import assert from 'node:assert/strict';
import { fleetPrSummary, workerPrSummary } from './openFleetPr.js';

test('fleetPrSummary: title is "Fleet: <goal>", body lists the merged workers', () => {
  const { title, body } = fleetPrSummary('Ship dark mode', ['Theme tokens', 'Toggle UI']);
  assert.equal(title, 'Fleet: Ship dark mode');
  assert.match(body, /^Ship dark mode/);
  assert.match(body, /- Theme tokens/);
  assert.match(body, /- Toggle UI/);
});

test('fleetPrSummary: an empty goal falls back to "Fleet"', () => {
  const { title, body } = fleetPrSummary('   ', ['One thing']);
  assert.equal(title, 'Fleet: Fleet');
  assert.match(body, /- One thing/);
});

test('fleetPrSummary: no merged workers still yields a valid body', () => {
  const { body } = fleetPrSummary('Goal', []);
  assert.match(body, /no worker changes/);
});

test('fleetPrSummary: an overlong goal is clamped to a sane title length', () => {
  const { title } = fleetPrSummary('x'.repeat(400), []);
  assert.ok(title.length <= 120, 'title stays within 120 chars');
  assert.match(title, /^Fleet: x/);
});

test('workerPrSummary: title is the worker title, body is its brief', () => {
  const { title, body } = workerPrSummary('Add CSV export', 'Create exporter.ts and wire the button.');
  assert.equal(title, 'Add CSV export');
  assert.equal(body, 'Create exporter.ts and wire the button.');
});

test('workerPrSummary: empty title/brief fall back sanely and title is clamped', () => {
  assert.equal(workerPrSummary('   ', '').title, 'Fleet worker');
  assert.equal(workerPrSummary('', 'just a brief').body, 'just a brief');
  assert.ok(workerPrSummary('x'.repeat(400), 'b').title.length <= 120);
});
