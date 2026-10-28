import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteWorktreePrompt, workspaceMenuGroups, type WorkspaceMenuProps } from './worktree-menu';
import type { WorkerLane } from '../hooks/useWorktrees';
const lane = (workerId: string, repoId: string): WorkerLane => ({
  workerId,
  repoId,
  computerId: 'mac',
  title: workerId,
  brief: '',
  status: 'review',
  messages: [],
});
const workers = {
  delhi: lane('delhi', 'jaquar'),
  chicago: lane('chicago', 'lucidity'),
};
test('worktree labels keep their identity alongside an evolving overview title', () => {
  const worker = { ...lane('one', 'lucidity'), title: 'Worktree 12', overview: {
    title: 'Worktree experience', summary: 'Now shaping conversation summaries.', updatedAt: '2026-10-28T12:00:00Z',
    topics: [{ title: 'Overview', summary: 'Discussing the sheet.', decisions: [] }],
  } };
  const selected: string[] = [];
  const groups = workspaceMenuGroups({ repoId: 'lucidity', repoLabel: 'Lucidity', workers: [worker],
    selectedWorker: 'one', repos: [], attention: [], scrim: '', onWorker: id => selected.push(id),
    onMain() {}, onNewWorker() {}, onRepo() {}, onChooseRepo() {} });
  const item = groups[1]!.items.find(row => row.id === 'one')!;
  assert.equal(item.title, 'Worktree 12 · Worktree experience');
  assert.equal(item.selected, true);
  item.action();
  assert.deepEqual(selected, ['one']);
});
test('the shared menu puts Main first, scopes worktrees to the repo, and keeps repository switching separate', () => {
  const calls: unknown[] = [];
  const props: WorkspaceMenuProps = {
    repoId: 'jaquar',
    repoLabel: 'jaquar',
    selectedWorker: 'delhi',
    workers: Object.values(workers),
    repos: [
      { id: 'jaquar', label: 'jaquar' },
      { id: 'lucidity', label: 'lucidity' },
    ],
    scrim: '',
    attention: [],
    onMain: () => calls.push('main'),
    onWorker: (id) => calls.push(id),
    onNewWorker: () => calls.push('new'),
    onRepo: (id) => calls.push(id),
    onChooseRepo: () => calls.push('choose'),
  };
  const groups = workspaceMenuGroups(props);
  assert.deepEqual(
    groups.map((group) => group.title),
    ['New', 'Worktrees - jaquar', 'Repositories'],
  );
  assert.deepEqual(
    groups[1]!.items.map((item) => item.title),
    ['Main', 'delhi'],
  );
  assert.equal(groups[1]!.items[1]!.selected, true);
  assert.equal(groups[0]!.items[1]!.title, 'Choose repo');
  groups[1]!.items[0]!.action();
  groups[2]!.items[1]!.action();
  assert.deepEqual(calls, ['main', 'lucidity']);
});
test('archived worktrees are not listed in the menu', () => {
  const props: WorkspaceMenuProps = {
    repoId: 'jaquar', repoLabel: 'jaquar', selectedWorker: null, workers: [{ ...lane('paris', 'jaquar'), archived: true }],
    repos: [], scrim: '', attention: [],
    onMain: () => {}, onWorker: () => {}, onNewWorker: () => {}, onRepo: () => {}, onChooseRepo: () => {},
  };
  const groups = workspaceMenuGroups(props);
  assert.deepEqual(groups.map((group) => group.title), ['New', 'Worktrees - jaquar', 'Repositories']);
  assert.deepEqual(groups[1]!.items.map((item) => item.title), ['Main']);
});
test('the delete question says what would be lost', () => {
  assert.equal(deleteWorktreePrompt({ commits: 3, uncommitted: false }), "This worktree has 3 commits that aren't in main. Delete anyway?");
  assert.equal(deleteWorktreePrompt({ commits: 1, uncommitted: true }), "This worktree has 1 commit that isn't in main, and uncommitted files. Delete anyway?");
  assert.match(deleteWorktreePrompt({ commits: 0, uncommitted: true }), /uncommitted files/);
});
