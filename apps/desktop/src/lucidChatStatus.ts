import type { LucidInvocation } from '@lucidity/shared';

export function lucidChatStatus(run: LucidInvocation): { text: string; working: boolean } | undefined {
  const detail = run.detail?.replace(/\bthis (?:run|turn)\b/g, 'this reply').replace(/\bnew request\b/g, 'new @lucid message');
  if (run.status === 'failed') return { text: detail || 'Lucid couldn’t reply. Send a new @lucid message to try again.', working: false };
  if (run.status === 'invalidated') return { text: detail || 'This message or your access changed. Send a new @lucid message if you still need help.', working: false };
  if (run.status === 'stopped') return { text: 'Lucid stopped.', working: false };
  if (run.status !== 'queued' && run.status !== 'running') return undefined;
  if (run.routingState === 'needs_repository' || run.routingState === 'needs_consent') return { text: detail || 'Choose a repository to continue.', working: false };
  if (run.status === 'queued') return { text: detail || 'Lucid is waiting for your computer.', working: false };
  if (detail?.startsWith('Connection lost.')) return { text: detail, working: false };
  return { text: 'Lucid is working…', working: true };
}
