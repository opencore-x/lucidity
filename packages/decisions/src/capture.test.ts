import test from 'node:test';
import assert from 'node:assert/strict';
import { captureDates, analyzeCapture, type CaptureInput } from './capture.js';
import type { AnswerFor, DecisionClient, DecisionQuestion, DecisionRequest, DecisionResult } from './types.js';

const reference = '2026-09-23T17:00:00Z';
test('dates resolve against capture time and IANA zone, not the worker clock', () => {
  const sunday = captureDates('Go for a walk on Sunday at 6 pm', reference, 'Asia/Kolkata');
  assert.equal(sunday.candidates[0]?.dueDate, '2026-09-27T12:30:00Z');
  assert.equal(sunday.candidates[0]?.precision, 'time');
  const november = captureDates('Due 13 Nov', reference, 'Asia/Kolkata');
  assert.equal(november.candidates[0]?.localDate, '2026-11-13');
  assert.equal(november.candidates[0]?.dueDate, '2026-11-12T18:30:00Z');
  assert.equal(november.candidates[0]?.precision, 'date');
  assert.equal(captureDates('tomorrow', '2026-09-23T22:00:00Z', 'Asia/Kolkata').candidates[0]?.localDate, '2026-09-25');
  assert.equal(captureDates('due 2026-11-13', reference, 'Asia/Kolkata').candidates[0]?.localDate, '2026-11-13');
});

test('missing timezone, ambiguous dates/times, recurrence and ranges are not guessed', () => {
  for (const text of ['due 03/04', 'Sunday at 6', 'every Sunday', 'Sep 25 - Sep 27']) {
    const result = captureDates(text, reference, 'Asia/Kolkata');
    assert.equal(result.candidates.length, 0, text);
    assert.ok(result.notices.length, text);
  }
  assert.equal(captureDates('tomorrow', reference).candidates.length, 0);
  assert.equal(captureDates('tomorrow', reference, 'Bad/Zone').candidates.length, 0);
  assert.equal(captureDates('due February 30, 2027', reference, 'UTC').candidates.length, 0);
});

test('calendar conversion uses target-date DST and declines nonexistent or repeated local times', () => {
  const beforeChange = '2026-03-06T12:00:00Z';
  assert.equal(captureDates('March 9 at 6 pm', beforeChange, 'America/New_York').candidates[0]?.dueDate, '2026-03-09T22:00:00Z');
  assert.equal(captureDates('March 8 at 2:30 am', beforeChange, 'America/New_York').candidates.length, 0);
  assert.equal(captureDates('November 1 at 1:30 am', reference, 'America/New_York').candidates.length, 0);
});

test('same-day date-only deadlines do not roll over after noon', () => {
  for (const capturedAt of ['2026-11-13T04:30:00Z', '2026-11-13T09:30:00Z', '2026-11-13T18:00:00Z'])
    assert.equal(captureDates('due 13 Nov', capturedAt, 'Asia/Kolkata').candidates[0]?.localDate, '2026-11-13');
  for (const capturedAt of ['2026-09-27T04:30:00Z', '2026-09-27T09:30:00Z'])
    assert.equal(captureDates('Walk Sunday', capturedAt, 'Asia/Kolkata').candidates[0]?.localDate, '2026-09-27');
  assert.equal(captureDates('due 13 Nov', '2026-11-14T09:30:00Z', 'Asia/Kolkata').candidates.length, 0);
});

test('recently passed month/day deadlines are declined unless the next year is explicit', () => {
  const november = '2026-11-13T09:30:00Z';
  assert.deepEqual(captureDates('due 12 Nov', november, 'Asia/Kolkata').notices, ['past_date']);
  assert.equal(captureDates('due 12 Nov 2027', november, 'Asia/Kolkata').candidates[0]?.localDate, '2027-11-12');
  assert.equal(captureDates('due 10 Jan', '2026-12-20T09:30:00Z', 'Asia/Kolkata').candidates[0]?.localDate, '2027-01-10');
  assert.equal(captureDates('due 31 Dec', '2027-01-01T09:30:00Z', 'Asia/Kolkata').candidates.length, 0);
});

test('dotted times, quantities, relative hours and ordinary each wording are understood', () => {
  assert.equal(captureDates('Call mom at 6.30 pm tomorrow', reference, 'Asia/Kolkata').candidates[0]?.dueDate, '2026-09-24T13:00:00Z');
  for (const text of ['Buy 2.5 kg rice tomorrow', 'Give each child a book tomorrow'])
    assert.equal(captureDates(text, reference, 'Asia/Kolkata').candidates[0]?.localDate, '2026-09-24');
  assert.equal(captureDates('Take pills in 2 hours', reference, 'Asia/Kolkata').candidates[0]?.dueDate, '2026-09-23T19:00:00Z');
  assert.equal(captureDates('Take pills in 2 hours', '2026-03-08T06:30:00Z', 'America/New_York').candidates[0]?.dueDate, '2026-03-08T08:30:00Z');
  assert.deepEqual(captureDates('Pay rent yesterday', reference, 'Asia/Kolkata').notices, ['past_date']);
});

function scripted(choices: Record<string, string>, confidence = 1, inspect?: (r: DecisionRequest<Record<string, DecisionQuestion>>) => void): DecisionClient {
  return { async evaluate<Q extends Record<string, DecisionQuestion>>(r: DecisionRequest<Q>): Promise<DecisionResult<Q>> {
    inspect?.(r);
    return { ok: true, model: 'scripted', elapsedMs: 1, answers: Object.fromEntries(Object.keys(r.questions).map(key => [key, {
      type: 'choice', choice: choices[key], confidence, probabilities: {},
    }])) as { [K in keyof Q]: AnswerFor<Q[K]> } };
  } };
}
const input: CaptureInput = {
  text: 'Go for a walk on Sunday at 6 pm in Health', capturedAt: reference, timeZone: 'Asia/Kolkata',
  projectLocked: false, dateLocked: false,
  projects: [{ id: 'health-id', name: 'Health' }],
  duplicates: [{ id: 'walk-id', title: 'Walk Sunday at 6 pm', dueDate: '2026-09-27T12:30:00Z' }],
};
const thresholds = { project: 0.95, date: 0.95, duplicate: 0.98 };

test('one batched call returns only shortlisted IDs and code-computed dates', async () => {
  let calls = 0;
  const result = await analyzeCapture(scripted({ intent: 'single', project: 'project_0', date: 'date_0', duplicate: 'task_0' }, 1, r => {
    calls++; assert.deepEqual(Object.keys(r.questions), ['intent', 'project', 'date', 'duplicate']);
  }), input, thresholds);
  assert.equal(calls, 1);
  assert.equal(result.suggestions?.project?.id, 'health-id');
  assert.equal(result.suggestions?.date?.dueDate, '2026-09-27T12:30:00Z');
  assert.equal(result.suggestions?.duplicate?.id, 'walk-id');
});

test('explicit fields, ambiguous intent, low confidence, and unsupported IDs cannot become changes', async () => {
  const locked = await analyzeCapture(scripted({ intent: 'single', duplicate: 'none' }, 1, r => {
    assert.equal(r.questions.project, undefined); assert.equal(r.questions.date, undefined);
    assert.deepEqual((r.state as { projects: unknown[] }).projects, []);
  }), { ...input, projectLocked: true, dateLocked: true }, thresholds);
  assert.equal(locked.suggestions?.date, undefined);
  for (const choices of [
    { intent: 'multiple', project: 'project_0', date: 'date_0', duplicate: 'task_0' },
    { intent: 'single', project: 'invented-id', date: 'invented-date', duplicate: 'invented-task' },
  ]) {
    const result = await analyzeCapture(scripted(choices), input, thresholds);
    assert.equal(result.suggestions?.project, undefined);
    assert.equal(result.suggestions?.date, undefined);
    assert.equal(result.suggestions?.duplicate, undefined);
  }
  const low = await analyzeCapture(scripted({ intent: 'single', project: 'project_0' }, 0.5), input, thresholds);
  assert.equal(low.suggestions?.project, undefined);
});
