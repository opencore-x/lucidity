import type { AgentHandoff } from '@lucidity/shared';
import type { Workspace } from './protocol.js';

/** Titles can change or collide; navigation uses the daemon's recorded source. */
export function handoffWorkspace(handoff: AgentHandoff, workspaces: Workspace[]): Workspace | undefined {
  if (handoff.kind === 'team-request' || !handoff.sourceConversationId) return;
  try {
    const key: unknown = JSON.parse(handoff.sourceConversationId);
    if (!Array.isArray(key) || key.length !== 3 || key[0] !== 'code'
      || typeof key[1] !== 'string' || typeof key[2] !== 'string') return;
    return workspaces.find(workspace => workspace.repoId === key[1]
      && (key[2] === 'in-place' ? !workspace.isolated && !workspace.workerId : workspace.workerId === key[2]));
  } catch { return; }
}
