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
    onRestore: (id) => calls.push(id),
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
test('archived worktrees offer Delete beside Restore only when the computer can delete', () => {
  const archived = { ...lane('paris', 'jaquar'), archived: true };
  const calls: string[] = [];
  const props: WorkspaceMenuProps = {
    repoId: 'jaquar', repoLabel: 'jaquar', selectedWorker: null, workers: [archived],
    repos: [], scrim: '', attention: [],
    onMain: () => {}, onWorker: () => {}, onNewWorker: () => {}, onRepo: () => {}, onChooseRepo: () => {},
    onRestore: (id) => calls.push(`restore ${id}`),
  };
  assert.deepEqual(workspaceMenuGroups(props).at(-1)!.items.map((item) => item.title), ['Restore paris']);
  const items = workspaceMenuGroups({ ...props, onDelete: (id) => calls.push(`delete ${id}`) }).at(-1)!.items;
  assert.deepEqual(items.map((item) => [item.title, !!item.destructive]), [['Restore paris', false], ['Delete paris', true]]);
  items[1]!.action();
  assert.deepEqual(calls, ['delete paris']);
});
test('the delete question says what would be lost', () => {
  assert.equal(deleteWorktreePrompt({ commits: 3, uncommitted: false }), "This worktree has 3 commits that aren't in main. Delete anyway?");
  assert.equal(deleteWorktreePrompt({ commits: 1, uncommitted: true }), "This worktree has 1 commit that isn't in main, and uncommitted files. Delete anyway?");
  assert.match(deleteWorktreePrompt({ commits: 0, uncommitted: true }), /uncommitted files/);
});
