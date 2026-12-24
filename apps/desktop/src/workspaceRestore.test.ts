import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomRequestTimeoutError } from '@lucidity/shared/room-client';
import { RemoteWorkbench, type WorkbenchConnection } from './workbench.js';
import type { HostEvent } from './protocol.js';

/** A computer whose first `failures` repository lists never get an answer. */
function computer(failures: number) {
  let lists = 0;
  const view = { auth: 'signed-in', account: { id: 'account' }, connected: true,
    presence: { daemonConnected: true, readOnly: false, computer: { id: 'computer', name: 'Mac mini' },
      runtime: { features: ['workspaces'], providers: { claude: { auth: 'authenticated' }, codex: { auth: 'authenticated' } } } } } as never;
  const client = { watchTurn() {}, unwatchTurn() {}, async request(request: { kind: string; command?: { action: string } }) {
    if (request.kind === 'repos') {
      if (lists++ < failures) throw new RoomRequestTimeoutError(request as never);
      return { kind: 'repos', repos: [{ id: 'repo', branch: 'dev', allowInPlace: true }] };
    }
    if (request.kind === 'getConfig') return { kind: 'config', config: { repos: [], codeProvider: 'claude' } };
    return { kind: 'workspaces', snapshot: request.command?.action === 'history'
      ? { workers: [], checkout: { revision: '0' }, runs: [] } : { workers: [], openedCheckouts: ['repo'] } };
  } };
  const connection: WorkbenchConnection = { view, client: client as never, subscribe: () => () => {} };
  return { connection, lists: () => lists };
}

async function until(check: () => boolean, label: string) {
  for (let n = 0; n < 400; n++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail(`Timed out waiting for ${label}`);
}

test('a first workspace list that fails stays restoring and is read again on its own', async () => {
  const { connection, lists } = computer(2);
  const events: HostEvent[] = [];
  const workbench = new RemoteWorkbench(connection, event => events.push(event), () => true, { retryMs: 20 });
  try {
    workbench.reconcile();
    await until(() => events.some(event => event.type === 'hostError'), 'the failure to be reported');
    // Nothing has been listed, so an empty list must not replace the saved view.
    assert.equal(workbench.snapshot.restoringWorkspaces, true);
    assert.equal(workbench.snapshot.workspaces.length, 0);
    // No further connection events arrive.
    await until(() => workbench.snapshot.workspaces.length === 1, 'the list to be read again');
    assert.equal(workbench.snapshot.restoringWorkspaces, false);
    assert.equal(lists(), 3);
  } finally { workbench.close(); }
});

test('closing the workbench stops the list retry', async () => {
  const { connection, lists } = computer(Infinity);
  const workbench = new RemoteWorkbench(connection, () => {}, () => true, { retryMs: 5 });
  workbench.reconcile();
  // A timed-out read is repeated once, so a third request is the scheduled retry.
  await until(() => lists() >= 3, 'a retry');
  workbench.close();
  const read = lists();
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(lists(), read);
});

test('a workspace that is not on the computer is still refused', async () => {
  const { connection } = computer(0);
  const workbench = new RemoteWorkbench(connection, () => {});
  try {
    workbench.reconcile();
    await until(() => workbench.snapshot.workspaces.length === 1, 'the list');
    await assert.rejects(workbench.call('activate', { workspaceId: 'remote:gone' }), /Select Main or a worktree on your paired computer\./);
  } finally { workbench.close(); }
});
