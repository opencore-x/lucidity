import { MessageSquare } from 'lucide-react';

export function agentMessageLabel(sender: string): string {
  const name = sender.trim();
  return name && name.toLowerCase() !== 'another agent'
    ? `Message from another agent · ${name}` : 'Message from another agent';
}

export function AgentMessageLabel({ sender }: { sender: string }) {
  return <span className="agent-handoff-label">
    <MessageSquare size={14} aria-hidden="true" />
    <span>{agentMessageLabel(sender)}</span>
  </span>;
}
