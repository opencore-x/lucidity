import test from 'node:test';
import assert from 'node:assert/strict';
import { RepositoryFolders } from './repositoryFolders.js';
import type { ConnectionView } from './protocol.js';

test('folder grants are native-selected, account-bound and never sent to a remote host', async () => {
  let view = { auth: 'signed-in', account: { id: 'account' }, connected: true, localComputerId: 'local', presence: { computer: { id: 'local' }, daemonConnected: true, readOnly: false } } as ConnectionView;
  let choose = async () => ['/selected/repo'];
  const calls: string[][] = [];
  const folders = new RepositoryFolders({ view: () => view, choose: () => choose(), add: async (_id, paths) => { calls.push(paths); return paths.map(path => ({ id: 'repo', path })); } });
  assert.equal((await folders.choose())?.length, 1);
  view = { ...view, localComputerId: 'different' };
  await assert.rejects(folders.choose(), /computer running/); assert.equal(calls.length, 1);
  view = { ...view, localComputerId: 'local' };
  choose = async () => { view = { ...view, auth: 'signed-out' }; return ['/selected/repo']; };
  await assert.rejects(folders.choose(), /changed/); assert.equal(calls.length, 1);
  view = { ...view, auth: 'signed-in' }; choose = async () => [];
  assert.equal(await folders.choose(), null); assert.equal(calls.length, 1);
});

test('folder selection reports names before the scan finishes and retains its result', async () => {
  let view = { auth: 'signed-in', account: { id: 'account' }, connected: true, localComputerId: 'local', presence: { computer: { id: 'local' }, daemonConnected: true, readOnly: false } } as ConnectionView;
  let finish!: (value: { id: string; path: string }[]) => void;
  let reject!: (error: Error) => void;
  let selection = ['/selected/Projects'];
  const states: string[] = [];
  const folders = new RepositoryFolders({ view: () => view, choose: async () => selection,
    add: () => new Promise((resolve, fail) => { finish = resolve; reject = fail; }), changed: scan => states.push(scan.status) });
  const scan = () => folders.scan;
  const pending = folders.choose();
  await Promise.resolve();
  assert.deepEqual(scan()?.folders, [{ name: 'Projects', path: '/selected/Projects' }]);
  assert.equal(scan()?.status, 'scanning');
  await assert.rejects(folders.choose(), /already in progress/);
  finish([{ id: 'repo', path: '/selected/Projects/repo' }]); await pending;
  assert.equal(scan()?.status, 'complete');
  selection = []; assert.equal(await folders.choose(), null);
  assert.equal(scan()?.status, 'complete');
  selection = ['/selected/Other'];
  const failed = folders.choose(); await Promise.resolve();
  reject(new Error('Agent update required')); await assert.rejects(failed, /Agent update required/);
  assert.equal(scan()?.status, 'failed');
  assert.deepEqual(scan()?.folders.map(folder => folder.name), ['Other']);
  assert.deepEqual(states, ['scanning', 'complete', 'scanning', 'failed']);
  view = { ...view, account: { ...view.account!, id: 'other-account' } };
  assert.equal(scan(), null);
});
