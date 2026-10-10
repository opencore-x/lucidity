import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceMenuGroups, type WorkspaceMenuProps } from './worktree-menu';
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
