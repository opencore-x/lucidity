import assert from 'node:assert/strict';
import test from 'node:test';
import { taskSharePath, type Task } from '@lucidity/shared';
import { useSheetStore } from '../stores/sheetStore';
import { createCodeTaskLinks } from './codeTaskLinks';

const taskId = '019dd044-9b22-7040-a7df-11c932265af4';
const commentId = '019dd044-9b22-7040-a7df-11c932265af5';
const task = { id: taskId, title: 'Launch checklist' } as Task;
const path = taskSharePath({ taskId });
const comment = `https://lucidity.build${taskSharePath({ taskId, commentId })}`;
const sheet = useSheetStore.getState;

function fixture() {
  sheet().resetState();
  const requests: { id: string; signal: AbortSignal; resolve: (task: Task) => void; reject: (error: unknown) => void }[] = [];
  const errors: string[] = [];
  const handler = createCodeTaskLinks(
    (id, signal) => new Promise<Task>((resolve, reject) => requests.push({ id, signal, resolve, reject })),
    reason => errors.push(reason),
  );
  return { ...handler, requests, errors };
}

test('Code opens one sheet for the verified task and targets the requested comment', async () => {
  const { open, requests, errors } = fixture();
  assert.equal(open(comment), true);
  open(`lucidity:/${path}?commentId=${commentId}`);
  assert.deepEqual(requests.map(request => request.id), [taskId]);
  assert.equal(sheet().isPresented, false);
  requests[0].resolve(task);
  await Promise.resolve();
  assert.deepEqual(sheet().taskStack, [task]);
  assert.deepEqual(sheet().commentFocus, { taskId, commentId });
  open(comment);
  sheet().closeSheet();
  open(comment);
  assert.equal(requests.length, 1);
  sheet().onDismissed();
  assert.equal(open(`lucidity-dev://${path}`), true);
  assert.equal(requests.length, 2);
  requests[1].resolve(task);
  await Promise.resolve();
  assert.equal(sheet().isPresented, true);
  assert.equal(sheet().commentFocus, null);
  assert.deepEqual(errors, []);
});

test('unrelated links pass through and ambiguous or malformed targets cannot load a task', () => {
  const { open, requests, errors } = fixture();
  for (const url of [`https://lucidity.build.evil.test${path}`, `https://lucidity.build@evil.test${path}`,
    `https://example.test${path}`, `http://lucidity.build${path}`, 'lucidity://recall/source?id=test',
    `lucidity://other${path}`, comment.replace('?', '/more?')]) assert.equal(open(url), false, url);
  assert.deepEqual(errors, []);
  for (const url of ['/task/invalid', `${path}?commentId=`, `${path}?commentId=%`, `${comment}&commentId=${commentId}`]) {
    assert.equal(open(url), true);
  }
  assert.deepEqual(errors, ['invalid', 'invalid', 'invalid', 'invalid']);
  assert.equal(requests.length, 0);
});

test('a new target, conversation change or another sheet supersedes both successes and failures', async () => {
  const { open, requests, cancel, errors } = fixture();
  open(path);
  open(comment);
  assert.ok(requests[0].signal.aborted);
  requests[0].reject({ status: 403 });
  cancel();
  assert.ok(requests[1].signal.aborted);
  requests[1].resolve(task);
  await Promise.resolve();
  assert.equal(sheet().isPresented, false);
  open(comment);
  sheet().openSheet(task);
  sheet().closeSheet();
  sheet().onDismissed();
  open(comment);
  assert.ok(requests[2].signal.aborted);
  requests[2].resolve(task);
  await Promise.resolve();
  assert.equal(sheet().isPresented, false);
  requests[3].resolve(task);
  await Promise.resolve();
  assert.equal(sheet().isPresented, true);
  assert.deepEqual(errors, []);
});

test('denied access, missing tasks, mismatched responses and offline failures never open cached content', async () => {
  const { open, requests, errors } = fixture();
  for (const status of [403, 404, 410, 500]) {
    open(comment);
    requests.at(-1)!.reject({ status });
    await new Promise(resolve => setImmediate(resolve));
  }
  open(comment);
  requests.at(-1)!.resolve({ ...task, id: commentId });
  await Promise.resolve();
  assert.deepEqual(errors, ['unavailable', 'unavailable', 'unavailable', 'network', 'unavailable']);
  assert.deepEqual(sheet().taskStack, []);
});
