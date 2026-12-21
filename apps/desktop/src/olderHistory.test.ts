import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import { mergeHistoryOrder } from './conversation.js';
import { OlderHistory } from './olderHistory.js';

const page = (start: number, end: number, revision = '0'): WorkspaceSnapshot => ({
  workers: [], checkout: { repoId: 'repo', conversationId: 'main', revision },
  runs: Array.from({ length: end - start }, (_, i) => ({ requestId: String(start + i), prompt: 'Synthetic turn',
    terminated: true, frames: [{ seq: 1, type: 'done', text: 'Synthetic reply' }] })),
  nextBefore: start ? String(start) : undefined,
});
const command = { action: 'history', repoId: 'repo', checkout: true, open: true } as const;
const tick = () => new Promise(resolve => setImmediate(resolve));

test('head reads avoid a waterfall and concurrent Desktop demands share the cursor', async () => {
  const pager = new OlderHistory();
  const requests: (string | undefined)[] = [];
  for (const key of ['account/mac/Main', 'account/mac/worker']) {
    const worker = key.endsWith('/worker');
    const scope: WorkspaceCommand = worker ? { action: 'history', repoId: 'repo', workerId: 'worker' } : command;
    const fetch = async (request: WorkspaceCommand) => {
      const { before } = request;
      requests.push(before);
      if (before) assert.equal(request.open, undefined);
      assert.equal(request.workerId, worker ? 'worker' : undefined);
      const end = before ? Number(before) : 1000;
      const result = page(end - 10, end);
      return worker ? { ...result, checkout: undefined } : result;
    };
    pager.select(key, 1);
    let order: readonly string[] = [];
    const head = await fetch(scope);
    pager.observe(key, head, scope, () => true, fetch, runs => {
      order = mergeHistoryOrder(order, runs.map(run => run.requestId));
    });
    await tick();
    assert.equal(requests.at(-1), undefined);
    assert.equal(order.length, 10);
    await Promise.all(Array.from({ length: 10 }, () => pager.load(key, () => {})));
    assert.equal(order.length, 20);
    assert.equal(pager.state(key, order, []).nextBefore, '980');
  }
  assert.deepEqual(requests, [undefined, '990', undefined, '990']);
});

test('Desktop reconnect marks a gap, retries its cursor, and rejoins cached order without idle reads', async () => {
  const pager = new OlderHistory();
  const key = 'account/mac/Main';
  let order: readonly string[] = [], fail = false;
  const calls: string[] = [];
  const fetch = async ({ before }: WorkspaceCommand) => {
    calls.push(before!);
    if (fail) { fail = false; throw new Error('Offline'); }
    return page(Number(before) - 10, Number(before));
  };
  const observe = (head: WorkspaceSnapshot) => pager.observe(key, head, command, () => true, fetch, runs => {
    order = mergeHistoryOrder(order, runs.map(run => run.requestId));
  });
  const state = () => pager.state(key, order, order.map(id => ({ id: id + ':user', role: 'user', text: id })));
  pager.select(key, 1);
  observe(page(30, 40));
  await pager.load(key, () => {});
  pager.select(undefined, 2);
  pager.select(key, 3);
  observe(page(55, 65));
  await tick();
  assert.deepEqual(calls, ['30']);
  assert.equal(state().historyGapBefore, '55:user');
  fail = true;
  await pager.load(key, () => {});
  assert.equal(state().olderHistoryStatus, 'error');
  assert.equal(state().historyGapBefore, '55:user');
  await pager.load(key, () => {});
  assert.equal(state().historyGapBefore, '45:user');
  await pager.load(key, () => {});
  assert.equal(state().historyGapBefore, undefined);
  assert.deepEqual(calls, ['30', '55', '55', '45']);
  assert.deepEqual(order, Array.from({ length: 45 }, (_, index) => String(index + 20)));
});

test('switching out and back cancels stale delivery, including after a revision change', async () => {
  const pager = new OlderHistory();
  const key = 'account/mac/Main';
  const loaded: string[][] = [];
  let finish!: (result: WorkspaceSnapshot) => void;
  const observe = (revision: string) => pager.observe(key, page(30, 40, revision), command, () => true,
    () => new Promise(resolve => { finish = resolve; }), runs => loaded.push(runs.map(run => run.requestId)));
  pager.select(key, 1);
  observe('0');
  const pending = pager.load(key, () => {});
  await tick();
  pager.select('account/mac/other', 1);
  pager.select(key, 1);
  await pending;
  const stale = finish;
  observe('1');
  stale(page(20, 30));
  await tick();
  assert.equal(loaded.length, 2);
  const current = pager.load(key, () => {});
  await tick();
  finish(page(20, 30, '1'));
  await current;
  assert.equal(loaded.at(-1)?.[0], '20');
});
