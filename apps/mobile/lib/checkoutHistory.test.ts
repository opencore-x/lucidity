import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutMessages, loadWorkspaceHistory } from './checkoutHistory';
import type { WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';

const snapshot = (revision: string): WorkspaceSnapshot => ({ workers: [],
  checkout: { repoId: 'repo', conversationId: 'main', revision },
  runs: [{ requestId: 'run', prompt: 'work', terminated: true,
    frames: [{ seq: 1, type: 'done', text: 'Saved answer' }] }],
});

test('Main rebuilds after a cold install and never restores another computer or cleared cache', () => {
  const cached = [{ id: 'old', role: 'lucid' as const, text: 'Old cached answer' }];
  assert.equal(checkoutMessages(snapshot('0'), [], undefined, 'mac')[1]?.text, 'Saved answer');
  assert.equal(checkoutMessages(snapshot('0'), cached, undefined, 'mac').length, 3);
  assert.equal(checkoutMessages(snapshot('clear'), cached, { computerId: 'mac', revision: '0' }, 'mac').length, 2);
  assert.equal(checkoutMessages(snapshot('0'), cached, { computerId: 'other', revision: '0' }, 'mac').length, 2);
  assert.equal(checkoutMessages(snapshot('clear'), cached, undefined, 'mac').length, 2);
});

test('history loads all pages in order and rejects a clear that races the next page', async () => {
  const latest = { ...snapshot('0'), nextBefore: 'run' };
  const older = { ...snapshot('0'), runs: [{ requestId: 'earlier', prompt: 'earlier', terminated: true, frames: [] }] };
  const loaded = await loadWorkspaceHistory(async () => older, { action: 'history', checkout: true, repoId: 'repo' }, latest);
  assert.deepEqual(loaded.runs?.map((run) => run.requestId), ['earlier', 'run']);
  await assert.rejects(loadWorkspaceHistory(async () => snapshot('cleared'), { action: 'history' }, latest), /cleared while loading/);
  await assert.rejects(loadWorkspaceHistory(async () => latest, { action: 'history' }, latest), /did not advance/);
});

test('opening Main records navigation once without marking pagination as another open', async () => {
  const commands: WorkspaceCommand[] = [];
  await loadWorkspaceHistory(async command => {
    commands.push(command);
    return command.before ? snapshot('0') : { ...snapshot('0'), nextBefore: 'older' };
  }, { action: 'history', checkout: true, repoId: 'repo', open: true });
  assert.equal(commands[0]?.open, true);
  assert.equal(commands[1]?.open, undefined);
  commands.length = 0;
  await loadWorkspaceHistory(async command => { commands.push(command); return snapshot('0'); },
    { action: 'history', checkout: true, repoId: 'repo', open: true }, { ...snapshot('0'), nextBefore: 'older' });
  assert.equal(commands.length, 1);
  assert.equal(commands[0]?.open, undefined, 'the already-fetched first page must not be replayed');
});

test('latest messages are visible while an older page is pending, and survive its failure', async () => {
  let rejectOlder!: (error: Error) => void;
  const pages: WorkspaceSnapshot[] = [];
  const loading = loadWorkspaceHistory(() => new Promise((_resolve, reject) => { rejectOlder = reject; }),
    { action: 'history', checkout: true, repoId: 'repo' }, { ...snapshot('0'), nextBefore: 'older' },
    page => { pages.push(page); });
  assert.equal(pages.length, 1);
  assert.equal(checkoutMessages(pages[0]!, [], undefined, 'mac')[1]?.text, 'Saved answer');
  rejectOlder(new Error('Connection interrupted'));
  await assert.rejects(loading, /Connection interrupted/);
  assert.equal(pages.length, 1, 'a failed archive page must not clear already delivered messages');
});

test('incremental history snapshots stay immutable and preserve newer live output', async () => {
  const pages: WorkspaceSnapshot[] = [];
  let cached = checkoutMessages(snapshot('0'), [], undefined, 'mac');
  cached[1] = { ...cached[1]!, text: 'New live answer', lastSeq: 3 };
  await loadWorkspaceHistory(async () => ({ ...snapshot('0'), runs: [
    { requestId: 'earlier', prompt: 'Earlier question', terminated: true, frames: [{ seq: 1, type: 'done', text: 'Earlier answer' }] },
  ] }), { action: 'history', checkout: true, repoId: 'repo' }, { ...snapshot('0'), nextBefore: 'older' }, page => {
    pages.push(page);
    cached = checkoutMessages(page, cached, { computerId: 'mac', revision: '0' }, 'mac');
  });
  assert.equal(pages[0]?.runs?.length, 1, 'later pages must not mutate a previously delivered snapshot');
  assert.deepEqual(pages[1]?.runs?.map(run => run.requestId), ['earlier', 'run']);
  assert.equal(cached.at(-1)?.text, 'New live answer');
});

test('navigation cancels pagination and a cleared history never mixes revisions', async () => {
  let requests = 0;
  await loadWorkspaceHistory(async () => { requests++; return snapshot('0'); },
    { action: 'history' }, { ...snapshot('0'), nextBefore: 'older' }, () => false);
  assert.equal(requests, 0, 'a stale account/computer must not request another page');
  const pages: WorkspaceSnapshot[] = [];
  await assert.rejects(loadWorkspaceHistory(async () => snapshot('cleared'), { action: 'history' },
    { ...snapshot('0'), nextBefore: 'older' }, page => { pages.push(page); }), /cleared while loading/);
  assert.deepEqual(pages.map(page => page.checkout?.revision), ['0']);
});
