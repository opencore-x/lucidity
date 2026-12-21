import type { AgentHandoff, WorkspaceRun } from '@lucidity/shared';
import type { Workspace } from './protocol.js';

/** Titles can change or collide; navigation uses the daemon's recorded source. */
function handoffSource(handoff: AgentHandoff) {
  if (handoff.kind === 'team-request' || !handoff.sourceConversationId) return;
  try {
    const key: unknown = JSON.parse(handoff.sourceConversationId);
    if (!Array.isArray(key) || key.length !== 3 || key[0] !== 'code'
      || typeof key[1] !== 'string' || typeof key[2] !== 'string') return;
    return { repoId: key[1], workerId: key[2] === 'in-place' ? undefined : key[2] };
  } catch { return; }
}

export function handoffWorkspace(handoff: AgentHandoff, workspaces: Workspace[]): Workspace | undefined {
  const source = handoffSource(handoff);
  if (!source) return;
  return workspaces.find(workspace => workspace.repoId === source.repoId && workspace.workerId === source.workerId
    && (source.workerId !== undefined || !workspace.isolated));
}

/** Display only. The daemon records the sender separately from the versioned
 * handoff packet. Only the packet carries the assignment scope in history. */
export function assignmentSource(run: WorkspaceRun, repoId: string, workerId: string) {
  const handoff = run.agentHandoff;
  if (run.terminated || !handoff || handoff.continuationOf) return;
  const source = handoffSource(handoff);
  if (!source || source.repoId !== repoId || source.workerId === workerId) return;
  try {
    // AgentMessages appends one JSON line. Never infer a job from message text.
    const packet = JSON.parse(run.prompt.slice(run.prompt.lastIndexOf('\n') + 1));
    if (packet?.version !== 1 || packet.requestId !== run.requestId ||
        packet.source?.conversationId !== handoff.sourceConversationId || packet.source.repoId !== repoId ||
        packet.target?.conversationId !== JSON.stringify(['code', repoId, workerId]) || packet.target.repoId !== repoId ||
        packet.message !== handoff.message) return;
    const scope = packet.context;
    if (typeof scope?.outcome === 'string' && scope.outcome.trim() ||
        typeof scope?.taskId === 'string' && scope.taskId.trim()) return {
      ...source, ...(typeof packet.source.revision === 'string' ? { revision: packet.source.revision } : {}),
    };
  } catch { return; }
}
