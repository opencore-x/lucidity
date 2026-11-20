import { Bot, Check } from 'lucide-react';
import type { AgentHandoff } from '@lucidity/shared';
import { PersonButton } from './PersonButton';
import { handoffWorkspace } from '../src/agentHandoff';
import type { Workspace } from '../src/protocol';

export function agentMessageLabel(handoff: AgentHandoff): string {
  if (handoff.kind === 'team-request') return `${handoff.owner?.name ?? handoff.sender} · Approved by ${handoff.approvedBy?.name ?? 'you'}`;
  return handoff.owner ? `${handoff.owner.name}’s agent · ${handoff.sender}` : `Agent message · ${handoff.sender}`;
}

export function AgentMessageLabel({ handoff, workspaces = [], onOpenWorkspace }: {
  handoff: AgentHandoff; workspaces?: Workspace[]; onOpenWorkspace?: (workspace: Workspace) => void;
}) {
  const source = handoffWorkspace(handoff, workspaces);
  return <div className="agent-handoff-label">
    {handoff.owner ? <PersonButton person={handoff.owner} /> : null}
    <span className="agent-handoff-origin">{handoff.kind === 'team-request' ? <Check size={14} aria-hidden="true" /> : <Bot size={14} aria-hidden="true" />}
      <span>{handoff.kind === 'team-request' ? `Approved by ${handoff.approvedBy?.name ?? 'you'}` : <>
        {handoff.owner ? 'Agent' : 'Agent message'} · {source && onOpenWorkspace
          ? <button type="button" className="agent-worktree-link" title={`Open ${source.name}`} aria-label={`Open ${handoff.sender} worktree`}
              onClick={() => onOpenWorkspace(source)}>{handoff.sender}</button>
          : <span title="Source worktree unavailable">{handoff.sender}</span>}
      </>}</span>
    </span>
  </div>;
}
