import * as React from 'react';
import { create } from 'zustand';
import type { WorkspaceSnapshot, WorkerWorkspace, WorktreeOperation } from '@lucidity/shared';
export const useAuth = () => ({ userId: 'lifecycle-preview' });
export const useComputerStore = create(() => ({ account: 'lifecycle-preview', status: 'open', presence: {
  daemonConnected: true, computer: { id: 'preview', name: 'Preview Mac' },
  runtime: { protocol: 1, features: ['workspaces'], permissions: ['coding'] },
} }));
export const useComputerUpdates = () => ({ connection: 'offline' });
export const useChromeInsets = () => ({ bottom: 64, left: 0, safeAreaExtra: 0 });
export const usePathname = () => '/code';
export const router = { push: () => {}, dismissTo: () => {} };
export const loadWorktrees = async () => null;
export const saveWorktrees = async () => {};
const worker: WorkerWorkspace = { workerId: '0190bd5e-6c3f-7abc-8def-000000001900', repoId: 'preview', title: 'Worktree 8',
  brief: '', workspaceId: 'preview', conversationId: 'preview', state: 'ready', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
let revision = 0;
let snapshot: WorkspaceSnapshot = { workers: [worker], scope: { repoIds: ['preview'], revision } };
const listeners = new Set<(snapshot: WorkspaceSnapshot, computerId: string) => void>();
export function emit(state: WorktreeOperation['state'], action: WorktreeOperation['action'] = 'archive', push = true) {
  snapshot = { workers: action === 'delete' && state === 'done' ? [] : [{ ...worker, state: state === 'done' || state === 'blocked' ? 'archived' : 'ready' }],
    scope: { repoIds: ['preview'], revision: ++revision }, operations: [{ id: '0190bd5e-6c3f-7abc-8def-000000001901',
      repoId: worker.repoId, workerId: worker.workerId, title: worker.title, action, state, updatedAt: new Date().toISOString(),
      message: state === 'waiting' ? 'Waiting for active work, queued messages and setup to finish.' : state === 'running' ? `${action === 'archive' ? 'Archiving' : 'Deleting'} worktree…` : state === 'blocked' ? 'Worktree archived, but not deleted: uncommitted files were preserved.' : state === 'failed' ? 'The archive command failed, so this worktree was kept.' : `Worktree ${action === 'archive' ? 'archived' : 'deleted'}`,
    }] };
  if (push) for (const listener of listeners) listener(snapshot, 'preview');
}
export function reset() {
  snapshot = { workers: [worker], operations: [], scope: { repoIds: ['preview'], revision: ++revision } };
  for (const listener of listeners) listener(snapshot, 'preview');
}
const client = {
  hasSubscription: () => true,
  pull: () => {},
  code(_repo: string, _prompt: string, callbacks: { onDone: (text: string, meta: { seq: number }) => void }) {
    setTimeout(() => {
      callbacks.onDone('Final reply preserved', { seq: 1 });
      emit('done');
    }, 600);
    return '0190bd5e-6c3f-7abc-8def-000000001902';
  },
  availability: () => ({ canSend: true }),
  subscribeWorkspaces(listener: (snapshot: WorkspaceSnapshot, computerId: string) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  async workspaces(command: { action: string }) { if (command.action === 'restore') reset(); return snapshot; },
};
export const getSharedRoomClient = () => client;

export const useFocusEffect = (callback: () => void | (() => void)) => React.useEffect(callback, [callback]);
