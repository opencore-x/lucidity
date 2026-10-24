import type { LucidInvocation } from '@lucidity/shared';

export function lucidInvocationView(
  run: LucidInvocation,
  rowId: string,
  myUserId: string | null,
) {
  const sourceId =
    run.source.kind === 'comment' ? run.source.commentId : run.source.messageId;
  const reply = rowId === run.replyId;
  return {
    reply,
    canStop:
      run.invokerId === myUserId && ['queued', 'running'].includes(run.status),
    link: reply
      ? { id: sourceId, label: 'View request' }
      : run.status === 'completed'
        ? { id: run.replyId, label: 'View Lucid reply' }
        : null,
    detail: reply ? null : run.detail,
  };
}

export const hasActiveLucid = (
  rows?: { lucidInvocation?: LucidInvocation }[],
) =>
  rows?.some(
    (row) =>
      row.lucidInvocation &&
      ['queued', 'running'].includes(row.lucidInvocation.status),
  ) ?? false;
