import assert from 'node:assert/strict';
import test from 'node:test';
import type { HostReadRequest, HostReadResult } from './hostReadClient';
import { RemoteWorkbench, type WorkbenchConnection } from './workbench';

const repoId = 'fixture/repo', workerId = '01900000-0000-7000-8000-0000000000aa', computerId = 'mac';
const until = async (check: () => boolean) => {
  for (let i = 0; i < 400 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(check());
};

test('an offline Desktop with nothing cached opens this Mac\'s conversations read-only and drops them when access ends', async t => {
  let allowed = true;
  const kinds: string[] = [];
  const read = async (request: HostReadRequest): Promise<HostReadResult> => {
    kinds.push(request.kind);
    if (!allowed) return { status: 'denied' };
    if (request.kind === 'discoverWorkspaces') return { status: 'ready', computerId, response: { kind: 'workspaceDiscovery',
      requestId: request.id, workspaces: [{ repoId, label: 'Main', revision: '2' }, { repoId, workerId, label: 'Fixture worktree', revision: '0' }] } };
    assert.equal(request.kind, 'workspaces');
    if (request.kind !== 'workspaces') return { status: 'denied' };
    const isolated = 'workerId' in request.command;
    return { status: 'ready', computerId, response: { kind: 'workspaces', requestId: request.id, snapshot: {
      workers: [], ...(isolated ? {} : { checkout: { repoId, revision: '2', conversationId: 'checkout' } }),
      runs: [{ requestId: '01900000-0000-7000-8000-000000000001', prompt: isolated ? 'Saved worktree prompt' : 'Saved Main prompt',
        frames: [], terminated: true }] } } };
  };
  const view = { auth: 'signed-in', workReady: true, account: { id: 'account', name: 'Fixture', email: 'fixture@example.com' },
    connected: false, presence: null };
  const workbench = new RemoteWorkbench({ view, subscribe: () => () => {}, hostReads: { read } } as unknown as WorkbenchConnection, () => {});
  t.after(() => workbench.close());
  workbench.reconcile();
  const rows = () => workbench.snapshot.workspaces;
  await until(() => rows().length === 2 && rows().some(row => row.messages.length > 0));
  assert.deepEqual(rows().map(row => row.name), ['Main', 'Fixture worktree']);
  for (const row of rows()) {
    assert.equal(row.composerNotice, 'Offline. Reading from this Mac. A draft waits here until you reconnect.');
    for (const action of [row.canSend, row.canQueue, row.writable, row.toolsAvailable, row.shellCommandsAvailable, row.canArchive])
      assert.ok(!action);
  }
  assert.equal(workbench.snapshot.approvals.length, 0);
  assert.equal(workbench.snapshot.workReady, false);
  const worktree = rows().find(row => row.workerId === workerId)!.id;
  await workbench.call('activate', { workspaceId: worktree });
  assert.ok(rows().find(row => row.id === worktree)!.messages.some(message => message.text === 'Saved worktree prompt'));

  assert.equal(workbench.snapshot.localAccessRefused, undefined);
  allowed = false;
  // The next read is refused, so everything this Mac listed goes.
  await workbench.call('activate', { workspaceId: rows()[0]!.id });
  assert.equal(rows().length, 0);
  workbench.reconcile();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(rows().length, 0);
  assert.equal(workbench.snapshot.localAccessRefused, true);
  allowed = true;
  workbench.reconcile();
  await until(() => rows().length === 2);
  assert.equal(workbench.snapshot.localAccessRefused, undefined);
});

test('after a cold start offline, a message held for the AI says it is waiting for internet', async t => {
  const message = 'Waiting for internet. This will run when you’re back online.';
  const queued = '01900000-0000-7000-8000-000000000002';
  const read = async (request: HostReadRequest): Promise<HostReadResult> => {
    if (request.kind === 'discoverWorkspaces') return { status: 'ready', computerId, response: { kind: 'workspaceDiscovery',
      requestId: request.id, workspaces: [{ repoId, workerId, label: 'Fixture worktree', revision: '0' }] } };
    return { status: 'ready', computerId, response: { kind: 'workspaces', requestId: request.id, snapshot: { workers: [],
      runs: [{ requestId: queued, prompt: 'Held prompt', terminated: false, frames: [{ type: 'accepted', requestId: queued, seq: 1 },
        { type: 'queue_state', requestId: queued, seq: 2, state: 'queued', waiting: 'connection', message }] }] } } };
  };
  const view = { auth: 'signed-in', workReady: true, account: { id: 'account', name: 'Fixture', email: 'fixture@example.com' },
    connected: false, presence: null };
  const workbench = new RemoteWorkbench({ view, subscribe: () => () => {}, hostReads: { read } } as unknown as WorkbenchConnection, () => {});
  t.after(() => workbench.close());
  workbench.reconcile();
  await until(() => !!workbench.snapshot.workspaces[0]?.queue.length);
  const row = workbench.snapshot.workspaces[0]!;
  assert.deepEqual(row.queue.map(item => [item.text, item.waitingForInternet]), [['Held prompt', true]]);
  assert.ok(!row.canSend && !row.canQueue);
});
