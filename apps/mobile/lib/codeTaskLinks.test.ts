import assert from 'node:assert/strict';
import test from 'node:test';
import { taskSharePath, type Task } from '@lucidity/shared';
import { useSheetStore } from '../stores/sheetStore';
import { createCodeTaskLinks, taskIdentifierResolver } from './codeTaskLinks';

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
  const request = (id: string, signal: AbortSignal) => new Promise<Task>((resolve, reject) => requests.push({ id, signal, resolve, reject }));
  const handler = createCodeTaskLinks(
    request,
    reason => errors.push(reason),
    (identifier, signal) => request(`identifier:${identifier}`, signal),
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

test('a transcript task identifier opens the task its resolver verified', async () => {
  const { open, requests, errors } = fixture();
  assert.equal(open('/task/LUCI-638'), true);
  open('/task/LUCI-638');
  assert.deepEqual(requests.map(request => request.id), ['identifier:LUCI-638']);
  requests[0].resolve(task);
  await Promise.resolve();
  assert.deepEqual(sheet().taskStack, [task]);
  assert.equal(sheet().commentFocus, null);
  assert.deepEqual(errors, []);
});

test('identifier failures say why and a newer tap or conversation change wins', async () => {
  const { open, requests, errors, cancel } = fixture();
  for (const status of [404, 403, 409, 500]) {
    open('/task/LUCI-638');
    requests.at(-1)!.reject({ status });
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(errors, ['unavailable', 'unavailable', 'ambiguous', 'network']);
  for (const url of ['/task/LUCI-638?commentId=x', '/task/luci-638', '/task/LUCI-0']) open(url);
  assert.deepEqual(errors.slice(4), ['invalid', 'invalid', 'invalid']);
  assert.equal(requests.length, 4);
  open('/task/LUCI-638');
  open('/task/LUCI-639');
  assert.ok(requests[4].signal.aborted);
  requests[4].resolve({ ...task, title: 'Stale' });
  cancel();
  assert.ok(requests[5].signal.aborted);
  requests[5].resolve(task);
  await Promise.resolve();
  assert.deepEqual(sheet().taskStack, []);
  assert.equal(errors.length, 7);
});

test('without an identifier resolver a reference cannot open anything', () => {
  sheet().resetState();
  const errors: string[] = [];
  const loads: string[] = [];
  const { open } = createCodeTaskLinks(async id => { loads.push(id); return task; }, reason => errors.push(reason));
  assert.equal(open('/task/LUCI-638'), true);
  assert.deepEqual([loads, errors], [[], ['invalid']]);
});

test('the identifier route must answer for the identifier that was tapped', async () => {
  const paths: string[] = [];
  let reply: unknown = { task, identifier: 'LUCI-640', matchedOn: 'LUCI-638', redirected: true };
  const resolve = taskIdentifierResolver(async path => { paths.push(path); return reply; });
  const signal = new AbortController().signal;
  assert.equal(await resolve('LUCI-638', signal), task);
  assert.deepEqual(paths, ['/api/tasks/by-identifier/LUCI-638']);
  for (const wrong of [{ task, matchedOn: 'LUCI-639' }, { matchedOn: 'LUCI-638' }, { task: {}, matchedOn: 'LUCI-638' }, undefined]) {
    reply = wrong;
    await assert.rejects(resolve('LUCI-638', signal), (error: { status?: number }) => error.status === 404);
  }
});
