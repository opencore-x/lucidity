import type { Workspace } from '../src/protocol';

export type AuroraVariant = 'work' | 'archive' | 'create';
export function workspaceIsWorking(workspace: Pick<Workspace, 'hasActiveTurn' | 'status' | 'preparing' | 'lifecycle'>): boolean {
  return !!workspace.hasActiveTurn && workspace.status === 'running' && !workspace.preparing && workspace.lifecycle?.state !== 'running';
}
export function workspaceNeedsAttention(workspace: Pick<Workspace, 'status'>): boolean {
  return workspace.status === 'needs-approval' || workspace.status === 'failed' || workspace.status === 'interrupted';
}

export function workspaceReviewReceipt(workspace: Workspace | undefined) {
  return workspace?.isolated && workspace.status === 'idle' && !workspace.hasActiveTurn && !workspace.queue.length &&
    !workspace.preparing && !workspace.preparationError && workspace.lifecycle?.state !== 'running' ? workspace.completedTurnId : undefined;
}

export function workspaceAurora(workspace: Pick<Workspace, 'preparing' | 'lifecycle' | 'hasActiveTurn' | 'status'>): AuroraVariant | null {
  if (workspace.lifecycle?.state === 'running') return 'archive';
  if (workspace.preparing) return 'create';
  return workspace.hasActiveTurn && workspace.status === 'running' ? 'work' : null;
}

export const workspaceStatusLabel: Record<Workspace['status'], string> = {
  idle: 'Idle',
  running: 'Working',
  'needs-approval': 'Needs you',
  interrupted: 'Stopped',
  failed: 'Needs attention',
};
