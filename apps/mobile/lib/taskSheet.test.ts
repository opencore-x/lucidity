import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import {
  canEditSheetTask,
  dateForPicker,
  localDateFromPicker,
  taskListConfirmsRemoval,
  taskParentCandidates,
  taskProjectMove,
} from './taskSheet';
import type { Task, Project } from '@lucidity/shared';

type Row = { id: string };
const task = { id: 'attention-task' };
const queryKey = ['tasks', { projectId: 'project' }];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('the first task tap stays open throughout a cold project-list fetch', async () => {
  const client = new QueryClient();
  const loading = deferred<Row[]>();
  const observer = new QueryObserver(client, { queryKey, queryFn: () => loading.promise });
  const unsubscribe = observer.subscribe(() => {});
  try {
    const fetching = observer.getCurrentResult();
    assert.equal(fetching.data, undefined);
    assert.equal(fetching.fetchStatus, 'fetching');
    assert.equal(taskListConfirmsRemoval(task.id, fetching), false);

    loading.resolve([task]);
    await observer.refetch();
    assert.equal(taskListConfirmsRemoval(task.id, observer.getCurrentResult()), false);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('an old empty cache cannot close a task while a refreshed list is arriving', async () => {
  const client = new QueryClient();
  client.setQueryData(queryKey, []);
  const loading = deferred<Row[]>();
  const observer = new QueryObserver(client, { queryKey, queryFn: () => loading.promise });
  const unsubscribe = observer.subscribe(() => {});
  try {
    const refreshing = observer.getCurrentResult();
    assert.equal(refreshing.status, 'success');
    assert.equal(refreshing.fetchStatus, 'fetching');
    assert.equal(taskListConfirmsRemoval(task.id, refreshing), false);

    loading.resolve([task]);
    await observer.refetch({ cancelRefetch: false });
    assert.equal(taskListConfirmsRemoval(task.id, observer.getCurrentResult()), false);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('a failed refetch is not evidence of deletion, even with an empty cached list', async () => {
  const client = new QueryClient();
  client.setQueryData(queryKey, []);
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: async (): Promise<Row[]> => {
      throw new Error('Network unavailable');
    },
    retry: false,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await observer.refetch({ cancelRefetch: false });
    const failed = observer.getCurrentResult();
    assert.equal(failed.status, 'error');
    assert.equal(taskListConfirmsRemoval(task.id, failed), false);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('a successful settled removal still dismisses a deleted task or subtask', async () => {
  const client = new QueryClient();
  client.setQueryData(queryKey, [task]);
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: async (): Promise<Row[]> => [],
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(taskListConfirmsRemoval(task.id, observer.getCurrentResult()), false);
    await observer.refetch();
    assert.equal(taskListConfirmsRemoval(task.id, observer.getCurrentResult()), true);
    assert.equal(taskListConfirmsRemoval(undefined, observer.getCurrentResult()), false);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('a paused refresh cannot close the task using an old list', () => {
  assert.equal(
    taskListConfirmsRemoval(task.id, { data: [], status: 'success', fetchStatus: 'paused' }),
    false
  );
});

test('task editing waits for confirmed write access but personal inbox tasks remain editable', () => {
  const projectTask = { projectId: 'project' } as Task;
  assert.equal(canEditSheetTask(projectTask, undefined), false);
  assert.equal(canEditSheetTask(projectTask, { userAccess: 'view' } as Project), false);
  assert.equal(canEditSheetTask(projectTask, { userAccess: 'edit' } as Project), true);
  assert.equal(canEditSheetTask(projectTask, { userAccess: 'owner' } as Project), true);
  assert.equal(canEditSheetTask({ projectId: null } as Task, undefined), true);
});

test('parent choices exclude descendants, completed tasks and tasks outside the current project', () => {
  const row = (
    id: string,
    parentTaskId: string | null = null,
    projectId: string | null = 'p',
    status: Task['status'] = 'pending'
  ) => ({ id, parentTaskId, projectId, status }) as Task;
  const current = row('current');
  const rows = [
    current,
    row('child', 'current'),
    row('grandchild', 'child'),
    row('unrelated'),
    row('complete', null, 'p', 'completed'),
    row('other-project', null, 'other'),
    row('inbox', null, null),
  ];
  assert.deepEqual(
    taskParentCandidates(rows, current).map((item) => item.id),
    ['unrelated']
  );
  // Corrupt historical cycles cannot hang the UI or offer self as a parent.
  assert.deepEqual(
    taskParentCandidates([row('current', 'child'), row('child', 'current')], current),
    []
  );
});

test('moving a task clears references that belong to its old project', () => {
  for (const destination of ['new-project', null]) {
    const moved = {
      projectId: 'old',
      milestoneId: 'old-milestone',
      parentTaskId: 'old-parent',
      assigneeId: 'old-member',
      title: 'Keep my content',
      ...taskProjectMove(destination),
    };
    assert.equal(moved.projectId, destination);
    assert.equal(moved.milestoneId, null);
    assert.equal(moved.parentTaskId, null);
    assert.equal(moved.assigneeId, null);
    assert.equal(moved.title, 'Keep my content');
  }
});

test('Compose calendar dates round-trip locally across positive and negative timezones', () => {
  const previousZone = process.env.TZ;
  try {
    for (const zone of ['Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Auckland']) {
      process.env.TZ = zone;
      const reminder = new Date(2026, 8, 28, 23, 45);
      assert.equal(dateForPicker(reminder), '2026-09-28T00:00:00.000Z', zone);
      const result = localDateFromPicker(new Date('2026-10-05T00:00:00Z'), reminder);
      assert.deepEqual(
        [
          result.getFullYear(),
          result.getMonth(),
          result.getDate(),
          result.getHours(),
          result.getMinutes(),
        ],
        [2026, 9, 5, 23, 45],
        zone
      );
      const newDue = localDateFromPicker(new Date('2026-10-05T00:00:00Z'));
      assert.deepEqual(
        [newDue.getFullYear(), newDue.getMonth(), newDue.getDate(), newDue.getHours()],
        [2026, 9, 5, 0],
        zone
      );
    }
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});
