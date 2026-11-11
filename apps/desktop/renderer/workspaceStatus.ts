import type { Workspace } from '../src/protocol';

export type AuroraVariant = 'work' | 'archive' | 'create';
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
