import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import type { Task } from '@lucidity/shared';
import { isTaskFinished, patchTasks, taskKey, taskListKey } from './taskCache';

function task(id: string, status: Task['status'] = 'pending'): Task {
  const now = new Date('2026-09-25T00:00:00Z');
  return {
    id,
    userId: 'me',
    projectId: null,
    title: 'Go watch a movie',
    description: null,
    status,
    priority: 500,
    position: null,
    taskNumber: 1,
    previousIdentifiers: [],
    milestoneId: null,
    parentTaskId: null,
    assigneeId: null,
    assignee: null,
    completedAt: status === 'completed' ? now : null,
    dueDate: null,
    reminderAt: null,
    recurringFrequency: null,
    reviewedAt: null,
    activeTimerStartedAt: null,
    totalElapsedSeconds: 0,
    createdAt: now,
    updatedAt: now,
  };
}

const openToday = taskListKey({ rootOnly: true, open: true, dueBefore: new Date('2026-09-26') });

test('a toggle on this phone finishes the task as soon as it patches the lists', () => {
  const client = new QueryClient();
  client.setQueryData(openToday, [task('movie')]);
  client.setQueryData(taskKey('movie'), task('movie'));
  assert.equal(isTaskFinished(client, 'movie'), false);

  patchTasks(client, (tasks) => tasks.map((t) => ({ ...t, status: 'completed' as const })));
  assert.equal(isTaskFinished(client, 'movie'), true);
});

test('the task stays finished once an open-only list refetches without it', () => {
  const client = new QueryClient();
  client.setQueryData(openToday, []);
  client.setQueryData(taskKey('movie'), task('movie', 'completed'));
  assert.equal(isTaskFinished(client, 'movie'), true);
});

test('a deleted task is finished, and one nothing has loaded is not', () => {
  const client = new QueryClient();
  client.setQueryData(taskKey('gone'), null);
  assert.equal(isTaskFinished(client, 'gone'), true);
  assert.equal(isTaskFinished(client, 'unknown'), false);
});

test('the single-task entry is never mistaken for a list', () => {
  const client = new QueryClient();
  client.setQueryData(openToday, [task('movie')]);
  client.setQueryData(taskKey('movie'), task('movie'));
  patchTasks(client, (tasks) => tasks.filter((t) => t.id !== 'movie'));
  assert.deepEqual(client.getQueryData(taskKey('movie')), task('movie'));
});
