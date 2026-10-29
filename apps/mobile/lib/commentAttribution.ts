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

/** Compact row label; the provider mark carries the AI attribution. */
export function commentAuthorName(comment: Comment, fallbackName: string): string {
  return comment.authorHandle ? `@${comment.authorHandle}` : comment.authorName || fallbackName;
}

/** Preserve explicit metadata in the menu without inferring a provider from a model or host. */
export function commentAttributionDetails(comment: Comment): string[] {
  const who = commentAuthorName(comment, 'Unknown author');
  const details = [comment.authorName && comment.authorHandle
    ? `${comment.authorName} (${who})` : who];
  const agent = commentAgent(comment);
  if (agent) {
    details.push(`Via ${agent.name}`);
    if (comment.agentModel) details.push(`Model: ${comment.agentModel}`);
    if (comment.agentClient) details.push(`Client: ${comment.agentClient}`);
  }
  return details;
}

export function commentAuthorLabel(comment: Comment, fallbackName: string): string {
  const who = commentAuthorName(comment, fallbackName);
  const agent = commentAgent(comment);
  if (!agent) return who;
  if (comment.lucidInvocation) return `${who} · via Lucid`;
  const name = comment.agentModel || agent.name;
  return `${who} · via ${name}${comment.agentClient ? ` (${comment.agentClient})` : ''}`;
}
