import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { taskListConfirmsRemoval } from './taskSheet';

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
