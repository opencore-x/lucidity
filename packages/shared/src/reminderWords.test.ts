import assert from 'node:assert/strict';
import test from 'node:test';
import { readRelativeReminder, relativeReminderLabel } from './reminderWords.js';
import { answerTo, taskEdit } from './commandLocal.js';
import { proposeClauses } from './commandText.js';

test('the birthday reminder is a calendar rule, independent of the current date', () => {
  const expected = { rule: { daysBefore: 1, time: '22:00' } };
  for (const words of ['the day before at 10pm', 'one day before at 10 p.m.', 'a day before at ten pm', 'the day before at 22:00']) {
    assert.deepEqual(readRelativeReminder(words), expected, words);
  }
  assert.deepEqual(readRelativeReminder('Remind me about Nitin’s birthday the day before at 10pm.'), expected);
  assert.equal(relativeReminderLabel(expected.rule), 'the day before at 22:00, every occurrence');
});

test('relative reminders support explicit calendar offsets and clock boundaries', () => {
  const cases = [
    ['two days before at 9am', 2, '09:00'], ['31 days before at 23:59', 31, '23:59'],
    ['the week before at noon', 7, '12:00'], ['two weeks before at 12am', 14, '00:00'],
    ['on the due date at midnight', 0, '00:00'], ['the same day at 12pm every time', 0, '12:00'],
  ] as const;
  for (const [words, daysBefore, time] of cases) assert.deepEqual(readRelativeReminder(words), { rule: { daysBefore, time } }, words);
});

test('incomplete or unsupported relative wording cannot become a reminder for today', () => {
  for (const words of ['the day before', 'the day before at 10', 'the day before at 25:00', 'the day before at 13pm', 'the day before at 10:70pm', '32 days before at 10pm', '-1 day before at 10pm', '1.5 days before at 10pm', '2 hours before at 10pm', 'two days before at 10pm and 11pm']) {
    assert.ok(readRelativeReminder(words) && 'error' in readRelativeReminder(words)!, words);
  }
  for (const words of ['tomorrow at 10pm', 'September 24 at 10pm', 'in two days at 10pm']) assert.equal(readRelativeReminder(words), null, words);
});

test('task edits, answers and compound birthday instructions preserve the relative words', () => {
  assert.deepEqual(taskEdit('remind me the day before at 10pm', []), { kind: 'remind', words: 'the day before at 10pm' });
  assert.deepEqual(answerTo('reminder', 'the day before at 10pm'), { kind: 'remind', words: 'the day before at 10pm' });
  assert.deepEqual(proposeClauses('make it repeat yearly and remind me the day before at 10pm'), ['make it repeat yearly', 'remind me the day before at 10pm']);
});

test('compound counts never silently use only the final number word', () => {
  for (const words of ['twenty one days before at 10pm', 'twenty-one days before at 10pm', 'one hundred and one days before at 10pm', 'one and a half days before at 10pm', 'one point five days before at 10pm']) {
    assert.ok(readRelativeReminder(words) && 'error' in readRelativeReminder(words)!, words);
  }
  assert.deepEqual(readRelativeReminder('21 days before at 10pm'), { rule: { daysBefore: 21, time: '22:00' } });
});
