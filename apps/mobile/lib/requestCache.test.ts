import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import type { RequestWithTask } from '@lucidity/shared';
import { cacheUpdatedRequest, requestListKey } from '../hooks/requestCache';

function request(id: string, organizationId = 'org-a'): RequestWithTask {
  const now = new Date('2026-09-15T00:00:00Z');
  return {
    id,
    organizationId,
    taskId: `task-${id}`,
    kind: 'procurement',
    quantity: 4,
    forProjectId: 'job-project',
    forProjectName: 'Office',
    isPrivate: false,
    notes: 'Warm white',
    identifier: 'PROC-1',
    createdAt: now,
    updatedAt: now,
    task: {
      id: `task-${id}`,
      userId: 'requester',
      projectId: 'procurement-project',
      title: 'LED bulbs',
      description: null,
      status: 'pending',
      priority: 500,
      position: null,
      taskNumber: 1,
      previousIdentifiers: [],
      milestoneId: null,
      parentTaskId: null,
      assigneeId: null,
      assignee: null,
      completedAt: null,
      dueDate: null,
      reminderAt: null,
      recurringFrequency: null,
      reviewedAt: null,
      activeTimerStartedAt: null,
      totalElapsedSeconds: 0,
      createdAt: now,
      updatedAt: now,
    },
  };
}

test('a saved assignment updates the avatar and removes the request from Unassigned immediately', () => {
  const client = new QueryClient();
  const original = request('one');
  const other = request('two');
  client.setQueryData(requestListKey('org-a'), [original, other]);
  const person = { id: 'buyer', name: 'Buyer', handle: 'buyer', avatarUrl: null };
  cacheUpdatedRequest(client, {
    ...original,
    task: { ...original.task, assigneeId: person.id, assignee: person },
  });

  const rows = client.getQueryData<RequestWithTask[]>(requestListKey('org-a'))!;
  assert.deepEqual(
    rows.map((row) => row.id),
    ['one', 'two']
  );
  assert.deepEqual(rows[0]!.task.assignee, person);
  assert.deepEqual(
    rows.filter((row) => !row.task.assigneeId).map((row) => row.id),
    ['two']
  );
  assert.equal(rows[0]!.task.projectId, 'procurement-project');
  assert.equal(rows[0]!.forProjectId, 'job-project');
  assert.equal(rows[0]!.notes, original.notes);
  assert.deepEqual(rows[1], other);
  client.clear();
});

test('clearing an assignment clears the avatar and returns it to Unassigned', () => {
  const client = new QueryClient();
  const original = request('one');
  client.setQueryData(requestListKey('org-a'), [
    {
      ...original,
      task: {
        ...original.task,
        assigneeId: 'buyer',
        assignee: {
          id: 'buyer',
          name: 'Buyer',
          handle: null,
          avatarUrl: null,
        },
      },
    },
  ]);
  cacheUpdatedRequest(client, original);
  const saved = client.getQueryData<RequestWithTask[]>(requestListKey('org-a'))![0]!;
  assert.equal(saved.task.assigneeId, null);
  assert.equal(saved.task.assignee, null);
  client.clear();
});

test('updates stay in their organization and do not create a partial list before it loads', () => {
  const client = new QueryClient();
  const otherOrg = request('other', 'org-b');
  client.setQueryData(requestListKey('org-b'), [otherOrg]);
  cacheUpdatedRequest(client, request('one'));
  assert.equal(client.getQueryData(requestListKey('org-a')), undefined);
  assert.deepEqual(client.getQueryData(requestListKey('org-b')), [otherOrg]);
  client.clear();
});
