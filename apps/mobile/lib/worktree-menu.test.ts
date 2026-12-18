import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopWorkspaceRepos, workspaceMenuGroups, worktreeDisplayName, type WorkspaceMenuProps } from './worktree-menu';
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
test('renamed worktrees show their title without repeating the generated worktree name', () => {
  const worker = { ...lane('doctor', 'lucidity'), title: 'Lucidity Doctor', shortName: 'Worktree 44' };
  const groups = workspaceMenuGroups({ repoId: 'lucidity', repoLabel: 'Lucidity', workers: [worker],
    selectedWorker: 'doctor', repos: [], attention: [], onWorker() {},
    onMain() {}, onNewWorker() {}, onRepo() {}, onChooseRepo() {} });
  assert.equal(groups[1]!.items[1]!.title, 'Lucidity Doctor');
});
test('the workspace label follows renames and falls back when a title is missing', () => {
  const lane = { title: 'Audit sign-in notices', shortName: 'Worktree 90' };
  assert.equal(worktreeDisplayName(lane), 'Audit sign-in notices');
  assert.equal(worktreeDisplayName({ ...lane, title: '  Workspace continuity  ' }), 'Workspace continuity');
  assert.equal(worktreeDisplayName({ ...lane, title: ' ' }), 'Worktree 90');
  assert.equal(worktreeDisplayName(), 'Worktree');
});
test('worktree labels keep their full name while the overview title evolves', () => {
  const worker = { ...lane('one', 'lucidity'), title: 'Worktree 12', overview: {
    title: 'Worktree experience', summary: 'Now shaping conversation summaries.', updatedAt: '2026-10-28T12:00:00Z',
    topics: [{ title: 'Overview', summary: 'Discussing the sheet.', decisions: [] }],
  } };
  const selected: string[] = [];
  const groups = workspaceMenuGroups({ repoId: 'lucidity', repoLabel: 'Lucidity', workers: [worker],
    selectedWorker: 'one', repos: [], attention: [], onWorker: id => selected.push(id),
    onMain() {}, onNewWorker() {}, onRepo() {}, onChooseRepo() {} });
  const item = groups[1]!.items.find(row => row.id === 'one')!;
  assert.equal(item.title, 'Worktree 12');
  assert.equal(item.selected, true);
  item.action();
  assert.deepEqual(selected, ['one']);
});
test('menu labels preserve full names and leave AI summaries in the overview', () => {
  const titles = [
    ['Worktree 25', 'Keyboard fixes', 'Worktree 25'],
    ['Worktree 33', undefined, 'Worktree 33'],
    ['Worktree 25', 'LUCIDITY Code Chat Keyboard and preparation-screen fixes', 'Worktree 25'],
    ['Worktree 25', '  Keyboard\n  fixes  ', 'Worktree 25'],
    ['Worktree 25', '   ', 'Worktree 25'],
    ['Auth cleanup', undefined, 'Auth cleanup'],
    ['Worktree 25', '🔧'.repeat(30), 'Worktree 25'],
    ['Worktree with a longer custom name', 'Keyboard fixes', 'Worktree with a longer custom name'],
  ] as const;
  for (const [title, topic, expected] of titles) {
    const worker: WorkerLane = { ...lane('one', 'lucidity'), title,
      overview: topic === undefined ? undefined : { title: topic, summary: '', topics: [], updatedAt: '2026-10-30T00:00:00Z' } };
    const groups = workspaceMenuGroups({ repoId: 'lucidity', repoLabel: 'Lucidity', workers: [worker],
      selectedWorker: 'one', repos: [], attention: [],
      onWorker() {}, onMain() {}, onNewWorker() {}, onRepo() {}, onChooseRepo() {} });
    assert.equal(groups[1]!.items[1]!.title, expected);
    assert.equal(worker.overview?.title, topic);
  }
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
    repos: [], attention: [],
    onMain: () => {}, onWorker: () => {}, onNewWorker: () => {}, onRepo: () => {}, onChooseRepo: () => {},
  };
  const groups = workspaceMenuGroups(props);
  assert.deepEqual(groups.map((group) => group.title), ['New', 'Worktrees - jaquar', 'Repositories']);
  assert.deepEqual(groups[1]!.items.map((item) => item.title), ['Main']);
});

test('the nested current repository uses live worktrees and the current workspace callbacks', () => {
  const calls: unknown[] = [];
  const props: WorkspaceMenuProps = {
    repoId: 'lucidity', repoLabel: 'Lucidity', selectedWorker: 'chicago',
    workers: [workers.chicago, workers.delhi, { ...lane('archived', 'lucidity'), archived: true }],
    repos: [{ id: 'jaquar', label: 'Jaquar', desktopWorktrees: [workers.delhi] },
      { id: 'lucidity', label: 'Lucidity', desktopWorktrees: [lane('stale', 'lucidity')] }],
    attention: ['lucidity'],
    onMain: () => calls.push('main'), onWorker: id => calls.push(id), onNewWorker: () => calls.push('new'),
    onChooseRepo: () => calls.push('choose'), onRepo: id => calls.push(id),
    onRepoWorkspace: (repo, worker) => calls.push([repo, worker]),
  };
  const groups = workspaceMenuGroups(props, { nestCurrentRepo: true });
  assert.deepEqual(groups.map(group => group.title), ['New', 'Repositories']);
  const [other, current] = groups[1]!.items;
  assert.deepEqual(current?.children?.map(item => [item.id, item.selected]), [['main', false], ['chicago', true]]);
  assert.equal(current?.children?.[0]?.attention, true);
  assert.equal(current?.attention, true);
  groups[0]!.items.forEach(item => item.action());
  current?.children?.forEach(item => item.action());
  other?.children?.[1]?.action();
  assert.deepEqual(calls, ['new', 'choose', 'main', 'chicago', ['jaquar', 'delhi']]);
  assert.equal(workspaceMenuGroups({ ...props, selectedWorker: null }, { nestCurrentRepo: true })[1]!.items[1]?.attention, false);
});

test('paired desktop repositories respect phone closes and complete empty lists', () => {
  const open = { computerId: 'mini', openRepos: ['repo', 'main-only'] };
  assert.deepEqual(desktopWorkspaceRepos(open, 'mini'), ['repo', 'main-only']);
  assert.deepEqual(desktopWorkspaceRepos(open, 'mini', ['repo']), ['main-only']);
  assert.deepEqual(desktopWorkspaceRepos(open, 'macbook'), []);
  assert.deepEqual(desktopWorkspaceRepos(open, undefined), []);
  assert.deepEqual(desktopWorkspaceRepos({ ...open, openRepos: [] }, 'mini'), []);
});

test('a fresh Code menu can select a desktop worktree directly or open a Main-only repo', () => {
  const calls: unknown[] = [];
  const props: WorkspaceMenuProps = {
    workers: [], attention: [], repos: [
      { id: 'lucidity', label: 'lucidity', desktopWorktrees: [workers.chicago, { ...lane('archived', 'lucidity'), archived: true }, workers.delhi] },
      { id: 'main-only', label: 'main-only' },
    ],
    onMain() {}, onWorker() {}, onNewWorker() {}, onChooseRepo() {},
    onRepo: id => calls.push(id), onRepoWorkspace: (repo, worker) => calls.push([repo, worker]),
  };
  const groups = workspaceMenuGroups(props);
  assert.equal(groups.length, 1);
  const [lucidity, mainOnly] = groups[0]!.items;
  assert.deepEqual(lucidity!.children?.map(item => item.title), ['Main', 'chicago']);
  lucidity!.children?.[1]?.action();
  mainOnly!.action();
  assert.deepEqual(calls, [['lucidity', 'chicago'], 'main-only']);
  assert.equal(workspaceMenuGroups({ ...props, repoId: 'lucidity', repoLabel: 'lucidity' })[2]?.items[0]?.children, undefined);
});
