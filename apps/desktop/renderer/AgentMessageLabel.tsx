import { Bot } from 'lucide-react';
import type { AgentHandoff } from '@lucidity/shared';
import { PersonButton } from './PersonButton';

export function agentMessageLabel(handoff: AgentHandoff): string {
  return handoff.owner ? `${handoff.owner.name}’s agent · ${handoff.sender}` : `Agent message · ${handoff.sender}`;
}

export function AgentMessageLabel({ handoff }: { handoff: AgentHandoff }) {
  return <div className="agent-handoff-label">
    {handoff.owner ? <PersonButton person={handoff.owner} /> : null}
    <span className="agent-handoff-origin"><Bot size={14} aria-hidden="true" />
      <span>{handoff.owner ? 'Agent' : 'Agent message'} · {handoff.sender}</span>
    </span>
  </div>;
}
