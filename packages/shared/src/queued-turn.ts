import { z } from 'zod';

export const SeparateTurnReasonSchema = z.enum(['scheduled-task', 'team-request', 'linked-continuation', 'reply', 'files', 'video']);
export type SeparateTurnReason = z.infer<typeof SeparateTurnReasonSchema>;

const labels: Record<SeparateTurnReason, string> = {
  'scheduled-task': 'Scheduled task',
  'team-request': 'Approved request',
  'linked-continuation': 'Reply from another agent',
  reply: 'Reply to an earlier message',
  files: 'Message with files',
  video: 'Message with video',
};

export function separateTurnLabel(reason: SeparateTurnReason): string {
  return `${labels[reason]} · runs on its own`;
}

export function separateTurnMessage(reason: SeparateTurnReason): string {
  if (reason === 'files' || reason === 'video') return 'This message will run as a separate turn with its attachments.';
  return `${labels[reason]}. This message will stay queued for a separate turn.`;
}

/** Withdrawing a file draft is supported only when the client can keep the files. */
export function separateTurnBlocksDraft(reason: SeparateTurnReason): reason is Exclude<SeparateTurnReason, 'files'> {
  return reason !== 'files';
}
