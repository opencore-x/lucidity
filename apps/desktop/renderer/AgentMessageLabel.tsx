import { Bot, Check } from 'lucide-react';
import type { AgentHandoff } from '@lucidity/shared';
import { PersonButton } from './PersonButton';

export function agentMessageLabel(handoff: AgentHandoff): string {
  if (handoff.kind === 'team-request') return `${handoff.owner?.name ?? handoff.sender} · Approved by ${handoff.approvedBy?.name ?? 'you'}`;
  return handoff.owner ? `${handoff.owner.name}’s agent · ${handoff.sender}` : `Agent message · ${handoff.sender}`;
}

export function AgentMessageLabel({ handoff }: { handoff: AgentHandoff }) {
  return <div className="agent-handoff-label">
    {handoff.owner ? <PersonButton person={handoff.owner} /> : null}
    <span className="agent-handoff-origin">{handoff.kind === 'team-request' ? <Check size={14} aria-hidden="true" /> : <Bot size={14} aria-hidden="true" />}
      <span>{handoff.kind === 'team-request' ? `Approved by ${handoff.approvedBy?.name ?? 'you'}` : `${handoff.owner ? 'Agent' : 'Agent message'} · ${handoff.sender}`}</span>
    </span>
  </div>;
}
