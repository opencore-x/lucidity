import type { Comment } from '@lucidity/shared';

/** Lucid is the speaker; the invoking person is secondary attribution. */
export function commentLucidRequester(comment: Comment, myUserId: string | null): string | null {
  if (comment.authorKind !== 'agent' || !comment.lucidInvocation) return null;
  const who = comment.lucidInvocation.invokerId === myUserId ? 'you'
    : comment.authorHandle ? `@${comment.authorHandle}` : comment.authorName || 'the author';
  return `Requested by ${who}`;
}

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
