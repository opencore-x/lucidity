import type { Comment } from '@lucidity/shared';

/** Never treat legacy source='claude' as a provider: Codex used that value too. */
export function commentAgent(comment: Pick<Comment, 'authorKind' | 'agentProvider' | 'lucidInvocation'>) {
  if (comment.authorKind !== 'agent') return null;
  if (comment.lucidInvocation) return { provider: null, name: 'Lucid' } as const;
  switch (comment.agentProvider) {
    case 'claude':
      return { provider: 'claude', name: 'Claude' } as const;
    case 'codex':
      return { provider: 'codex', name: 'Codex' } as const;
    default:
      return { provider: null, name: 'AI' } as const;
  }
}

export function commentAuthorLabel(comment: Comment, fallbackName: string): string {
  const who = comment.authorHandle
    ? `@${comment.authorHandle}`
    : comment.authorName || fallbackName;
  const agent = commentAgent(comment);
  if (!agent) return who;
  if (comment.lucidInvocation) return `${who} · via Lucid`;
  const name = comment.agentModel || agent.name;
  return `${who} · via ${name}${comment.agentClient ? ` (${comment.agentClient})` : ''}`;
}
