import test from 'node:test';
import assert from 'node:assert/strict';
import { RepositoryFolders } from './repositoryFolders.js';
import type { ConnectionView } from './protocol.js';

test('folder grants are native-selected, account-bound and never sent to a remote host', async () => {
  let view = { auth: 'signed-in', account: { id: 'account' }, connected: true, localComputerId: 'local', presence: { computer: { id: 'local' }, daemonConnected: true, readOnly: false } } as ConnectionView;
  let choose = async () => ['/selected/repo'];
  const calls: string[][] = [];
  const folders = new RepositoryFolders({ view: () => view, choose: () => choose(), add: async (_id, paths) => { calls.push(paths); return paths.map(path => ({ id: 'repo', path })); } });
  assert.equal((await folders.choose()).length, 1);
  view = { ...view, localComputerId: 'different' };
  await assert.rejects(folders.choose(), /computer running/); assert.equal(calls.length, 1);
  view = { ...view, localComputerId: 'local' };
  choose = async () => { view = { ...view, auth: 'signed-out' }; return ['/selected/repo']; };
  await assert.rejects(folders.choose(), /changed/); assert.equal(calls.length, 1);
  view = { ...view, auth: 'signed-in' }; choose = async () => [];
  assert.deepEqual(await folders.choose(), []); assert.equal(calls.length, 1);
});
