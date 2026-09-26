import test from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '@lucidity/shared';
import { taskCompletion } from './taskCompletion';

test('a completion keeps the selected birthday occurrence even after the task advances', () => {
  const task = { id: 'birthday', recurringFrequency: 'yearly', currentOccurrenceId: 'year-2027', dueDate: new Date('2027-09-25'), status: 'pending' } as Task;
  const request = taskCompletion(task, task.id);
  task.currentOccurrenceId = 'year-2028'; task.dueDate = new Date('2028-09-25');
  assert.equal(request.occurrenceId, 'year-2027'); assert.equal(request.state, 'completed');
  assert.equal(request.occurrenceDate, '2027-09-25');
});
test('an optimistic checkbox cannot turn a second recurring completion into Undo', () => {
  const task = { recurringFrequency: 'yearly', currentOccurrenceId: 'year-2027', status: 'completed' } as Task;
  assert.equal(taskCompletion(task, 'birthday').state, 'completed');
});
test('missing recurrence identity requires refresh; ordinary completion still supports reopening', () => {
  assert.equal(taskCompletion({ recurringFrequency: 'yearly' } as Task, 'birthday').needsRefresh, true);
  assert.equal(taskCompletion(undefined, 'missing').needsRefresh, true);
  assert.equal(taskCompletion({ status: 'completed' } as Task, 'ordinary').state, 'pending');
});
