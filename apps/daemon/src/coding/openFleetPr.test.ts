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

// #308: the lane title is the first line of what was typed at the board, so it names the request
// and is usually cut off mid-thought ("From task screen if I visit"). The worker's own commit
// subjects say what it changed, and they're on the branch by the time anything is delivered.

test('workerPrSummary: the commit subject beats the lane title, without its prefix', () => {
  const { title } = workerPrSummary('From task screen if I visit', 'the brief', [
    'Lucid: Keep the composer mounted when the sheet closes',
  ]);
  assert.equal(title, 'Keep the composer mounted when the sheet closes');
});

test('workerPrSummary: several commits title from the FIRST and list the rest', () => {
  const { title, body } = workerPrSummary('lane title', 'do the thing', [
    'Lucid: Add the CSV exporter',
    'Lucid: Wire the export button',
    'Lucid: Handle an empty table',
  ]);
  assert.equal(title, 'Add the CSV exporter');
  assert.equal(
    body,
    'do the thing\n\nCommits:\n- Add the CSV exporter\n- Wire the export button\n- Handle an empty table',
  );
});

test('workerPrSummary: one commit needs no list, it just said it in the title', () => {
  const { title, body } = workerPrSummary('lane title', 'do the thing', ['Lucid: Add the exporter']);
  assert.equal(title, 'Add the exporter');
  assert.equal(body, 'do the thing');
});

test('workerPrSummary: unreadable or empty subjects fall back to the lane title', () => {
  // `commitSubjects` answers [] on any git trouble, and a delivery must never fail over a title.
  assert.equal(workerPrSummary('Add CSV export', 'b', []).title, 'Add CSV export');
  assert.equal(workerPrSummary('Add CSV export', 'b', ['Lucid:', '   ']).title, 'Add CSV export');
});

test('workerPrSummary: a subject with no prefix is used as-is', () => {
  // Not every commit on the branch is Lucid's: a steered worker can carry a hand-written one.
  assert.equal(workerPrSummary('lane', 'b', ['Fix the flaky test']).title, 'Fix the flaky test');
});

test('workerPrSummary: an overlong commit subject is clamped', () => {
  assert.ok(workerPrSummary('lane', 'b', [`Lucid: ${'x'.repeat(400)}`]).title.length <= 120);
});
