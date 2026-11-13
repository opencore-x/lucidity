import test from 'node:test';
import assert from 'node:assert/strict';
import { setupWorktree, workspaceLane } from './worktree-setup';
import { healLanes } from './worktreeHeal';
import type { WorkerLane } from '../hooks/useWorktrees';
import type { WorkspaceSnapshot, WorkerWorkspace } from '@lucidity/shared';

const input = { repoId: 'jaquar', workerId: 'w1', computerId: 'mac' };
const ready: WorkerWorkspace = {
  ...input,
  title: 'Delhi',
  shortName: 'Worktree 12',
  brief: '',
  workspaceId: 'w1',
  conversationId: 'c1',
  branch: 'feature/w1',
  state: 'ready',
  createdAt: '2026-10-05T00:00:00Z',
  updatedAt: '2026-10-05T00:00:00Z',
};
function fixture() {
  let lane: WorkerLane | undefined;
  return {
    read: () => lane,
    write: (update: (current: WorkerLane | undefined) => WorkerLane) => {
      lane = update(lane);
    },
  };
}
test('creation publishes the tab before a delayed response and keeps messages typed during setup', async () => {
  const state = fixture();
  let complete!: (result: WorkspaceSnapshot) => void;
  const pending = setupWorktree(input, {
    ...state,
    request: async (command) => {
      assert.deepEqual(command, {
        action: 'create',
        repoId: 'jaquar',
        workerId: 'w1',
      });
      assert.equal(state.read()?.setupState, 'creating');
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  });
  assert.equal(state.read()?.workerId, 'w1');
  assert.equal(state.read()?.setupState, 'creating');
  state.write((current) => ({
    ...current!,
    messages: [{ id: 'm1', role: 'user', text: 'My first request' }],
  }));
  complete({ workers: [ready] });
  await pending;
  assert.equal(state.read()?.title, 'Delhi');
  assert.equal(state.read()?.shortName, 'Worktree 12');
  assert.equal(state.read()?.setupState, 'ready');
  assert.equal(state.read()?.computerId, 'mac');
  assert.equal(state.read()?.messages[0]?.text, 'My first request');
});
test('setup failure leaves a selectable tab and retry reuses its identity', async () => {
  const state = fixture();
  await setupWorktree(input, {
    ...state,
    request: async () => {
      throw new Error('Fetch timed out');
    },
  });
  assert.equal(state.read()?.setupState, 'setup_failed');
  assert.equal(state.read()?.detail, 'Fetch timed out');
  state.write((current) => ({ ...current!, title: 'My worktree' }));
  await setupWorktree(input, {
    ...state,
    request: async (command) => {
      assert.equal(command.workerId, 'w1');
      assert.equal(state.read()?.title, 'My worktree');
      return { workers: [ready] };
    },
  });
  assert.equal(state.read()?.setupState, 'ready');
  assert.equal(state.read()?.status, 'review');
  assert.equal(state.read()?.detail, undefined);
});
test('a late timeout does not overwrite confirmed setup, and a late success does not unarchive it', async () => {
  for (const archived of [false, true]) {
    const state = fixture();
    let finish!: () => void;
    const pending = setupWorktree(input, {
      ...state,
      request: () =>
        new Promise((resolve, reject) => {
          finish = () =>
            archived
              ? resolve({ workers: [ready] })
              : reject(new Error('Late timeout'));
        }),
    });
    state.write((current) =>
      workspaceLane(
        { ...ready, state: archived ? 'archived' : 'ready' },
        current,
      ),
    );
    finish();
    await pending;
    assert.equal(state.read()?.setupState, archived ? 'archived' : 'ready');
    assert.equal(state.read()?.detail, undefined);
  }
});
test('a restarted phone can retry an unconfirmed creation instead of showing setup forever', async () => {
  const state = fixture();
  let complete!: (result: WorkspaceSnapshot) => void;
  const pending = setupWorktree(input, {
    ...state,
    request: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  });
  const restored = healLanes({ w1: state.read()! }).w1!;
  assert.equal(restored.setupState, 'setup_failed');
  assert.equal(restored.workerId, input.workerId);
  complete({ workers: [ready] });
  await pending;
});
