import test from 'node:test';
import assert from 'node:assert/strict';
import { CaptureContextSchema, formatCapturedDueDate, createCaptureContext } from './smartCapture.js';
import { CreateTaskSchema } from './schemas/task.js';

test('captured calendar date survives UTC conversion and timed deadlines keep their zone', () => {
  const date = formatCapturedDueDate({ dueDate: '2026-11-12T18:30:00Z', dueDatePrecision: 'date', dueTimeZone: 'Asia/Kolkata' });
  assert.equal(date?.dateInputValue, '2026-11-13');
  const timed = formatCapturedDueDate({ dueDate: '2026-09-27T12:30:00Z', dueDatePrecision: 'time', dueTimeZone: 'Asia/Kolkata' });
  assert.match(timed!.label, /6:00 PM/);
  assert.equal(formatCapturedDueDate({ dueDate: '2026-09-27T12:30:00Z' }), null);
});

test('capture metadata requires a real timezone and supports explicit empty-field choices', () => {
  const context = { capturedAt: '2026-09-23T17:00:00Z', timeZone: 'Asia/Kolkata', source: 'watch', lockedFields: ['project', 'date'] };
  assert.equal(CaptureContextSchema.safeParse(context).success, true);
  assert.equal(CaptureContextSchema.safeParse({ ...context, timeZone: 'Bad/Zone' }).success, false);
  assert.equal(CaptureContextSchema.safeParse({ ...context, capturedAt: 'next week' }).success, false);
});


test('capture producers distinguish untouched defaults from explicit Inbox and no-date choices', () => {
  assert.deepEqual(createCaptureContext('app', {}).lockedFields, []);
  assert.deepEqual(createCaptureContext('web', { projectId: null, dueDate: null }).lockedFields, ['project', 'date']);
  const original = createCaptureContext('app', { projectId: null });
  const retry = createCaptureContext('app', { projectId: null, captureContext: original });
  assert.equal(retry.capturedAt, original.capturedAt);
  assert.deepEqual(retry.lockedFields, ['project']);
});

test('an explicit no-date create is saved without a date, not as 1970', () => {
  assert.equal(CreateTaskSchema.parse({ title: 'buy sun cream', dueDate: null }).dueDate, null);
  assert.equal(CreateTaskSchema.parse({ title: 'x' }).dueDate, undefined);
  assert.equal(CreateTaskSchema.parse({ title: 'x', dueDate: '2026-09-27T12:30:00Z' }).dueDate?.toISOString(), '2026-09-27T12:30:00.000Z');
});
