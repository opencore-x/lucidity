import type { Workspace } from '../src/protocol';

export const workspaceStatusLabel: Record<Workspace['status'], string> = {
  idle: 'Idle',
  running: 'Working',
  'needs-approval': 'Needs you',
  interrupted: 'Stopped',
  failed: 'Needs attention',
};
