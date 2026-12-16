import { ConversationSourceResultSchema, type ConversationSource, type WorkspaceCommand, type WorkspaceSnapshot } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';

export interface CodeReplyScope {
  account: string;
  computer: string;
  repoId: string;
  workerId?: string;
  revision: string;
}

export interface CodeReplyDraft {
  scope: CodeReplyScope;
  messageId: string;
  excerpt: string;
  role: 'user' | 'assistant';
  source?: ConversationSource;
  selectedText?: string;
}

export const codeReplyScopeKey = (scope: CodeReplyScope) =>
  JSON.stringify([scope.account, scope.computer, scope.repoId, scope.workerId ?? null, scope.revision]);

export function sameCodeReplyScope(left: CodeReplyScope, right: CodeReplyScope | undefined) {
  return !!right && codeReplyScopeKey(left) === codeReplyScopeKey(right);
}

export const replyExcerpt = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, 160);

export function quoteCodeSelection(text: string, selectedText?: string) {
  if (!selectedText) return text;
  const quote = selectedText.split(/\r?\n/).map(line => `> ${line}`).join('\n').trimEnd();
  // A failed or withdrawn send can restore the already quoted payload.
  return text === quote || text.startsWith(`${quote}\n\n`) ? text : `${quote}\n\n${text}`;
}

const settled = (message?: AskMessage) =>
  !!message && ['done', 'error', 'cancelled'].includes(message.state ?? '');

export function codeReplyMessageId(message: AskMessage, messages: AskMessage[]): string | undefined {
  if (message.role === 'notice' || message.linkedAgentReply || message.outbox ||
      !(message.text.trim() || message.images?.length || message.attachments?.length)) return;
  if (message.replySourceId !== undefined) return message.replySourceId || undefined;
  if (!message.requestId) return message.id;
  if (message.role === 'lucid') return settled(message) ? `${message.requestId}:reply` : undefined;
  const turnId = message.steering?.targetId ?? message.requestId;
  return settled(messages.find(item => item.role === 'lucid' && item.requestId === turnId))
    ? `${message.requestId}:user` : undefined;
}

export async function readCodeMessage(scope: Pick<CodeReplyScope, 'repoId' | 'workerId'>,
  target: { messageId: string } | { source: ConversationSource },
  sameConnection: () => boolean, send: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>) {
  const check = () => {
    if (!sameConnection()) throw new Error('Reconnect the original conversation to read this message.');
  };
  check();
  const result = await send({ action: 'message-source', repoId: scope.repoId,
    ...(scope.workerId ? { workerId: scope.workerId } : { checkout: true }), ...target });
  check();
  if (!result.sourceResult) throw new Error('Update Lucidity on your computer to reply to messages.');
  return ConversationSourceResultSchema.parse(result.sourceResult);
}

export function codeReplyProblem(reply: CodeReplyDraft | undefined, scope: CodeReplyScope | undefined,
  text: string, supported: boolean): string | undefined {
  if (!reply) return;
  if (!sameCodeReplyScope(reply.scope, scope)) return 'This reference belongs to another conversation. Remove it to send here.';
  if (/^\s*[!/]/.test(text)) return 'Remove the message reference before running a command.';
  if (!supported) return 'Update or reconnect Lucidity on your computer to send this reply.';
  if (!reply.source) return 'Wait for the original message to load, or remove the reference.';
}
