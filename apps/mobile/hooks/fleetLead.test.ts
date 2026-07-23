import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLeadPrompt, parseLeadDecision, type LeadWorkerView } from './fleetLead.js';

const WORKERS: LeadWorkerView[] = [
  { workerId: 'w-1', title: 'CSV export', status: 'working', lastReply: 'Added the exporter.' },
  { workerId: 'w-2', title: 'Reports page', status: 'review' },
];

// The Lead runs on the cheap chat model, so its reply is only mostly JSON. Everything here is
// about the board never doing something surprising with a sloppy answer: the fallback is always
// "spawn", which is exactly what the composer did before the Lead existed.

test('reads a clean decision', () => {
  assert.deepEqual(parseLeadDecision('{"action":"steer","workerId":"w-1"}', WORKERS), {
    action: 'steer',
    workerId: 'w-1',
  });
});

test('digs the decision out of prose and code fences', () => {
  const raw = 'Sure! Here you go:\n```json\n{"action":"answer","answer":"Worker 1 added the exporter."}\n```\n';
  assert.deepEqual(parseLeadDecision(raw, WORKERS), {
    action: 'answer',
    answer: 'Worker 1 added the exporter.',
  });
});

test('keeps a spawn title and a close-call alternative', () => {
  assert.deepEqual(
    parseLeadDecision(
      '{"action":"spawn","title":"Add CSV export","alternativeWorkerId":"w-2"}',
      WORKERS,
    ),
    { action: 'spawn', title: 'Add CSV export', alternativeWorkerId: 'w-2' },
  );
});

// A steer at a worker that isn't there would send the message nowhere at all — strictly worse
// than starting the work, which is the one outcome that can't silently lose it.
test('a steer at an unknown worker becomes a spawn', () => {
  assert.deepEqual(parseLeadDecision('{"action":"steer","workerId":"ghost"}', WORKERS), {
    action: 'spawn',
  });
});

test('drops an invented alternative rather than offering a dead correction', () => {
  assert.deepEqual(
    parseLeadDecision('{"action":"spawn","title":"x","alternativeWorkerId":"ghost"}', WORKERS),
    { action: 'spawn', title: 'x' },
  );
});

test('an empty answer is not an answer', () => {
  assert.equal(parseLeadDecision('{"action":"answer","answer":"   "}', WORKERS), null);
});

test('junk, prose, and unknown actions parse to nothing (caller spawns)', () => {
  for (const raw of ['', 'no idea', '{oops', '{"action":"delete"}', '{}']) {
    assert.equal(parseLeadDecision(raw, WORKERS), null, raw);
  }
});

test('the prompt carries every worker, its status, and what it last said', () => {
  const p = buildLeadPrompt('what did the csv one say?', WORKERS);
  assert.match(p, /id=w-1/);
  assert.match(p, /"CSV export"/);
  assert.match(p, /working/);
  assert.match(p, /Added the exporter\./);
  assert.match(p, /what did the csv one say\?/);
});

test('the prompt says so when there are no workers', () => {
  assert.match(buildLeadPrompt('anything', []), /no workers yet/i);
});
