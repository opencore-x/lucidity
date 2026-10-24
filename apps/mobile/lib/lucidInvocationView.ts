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
    canFollowup: run.invokerId === myUserId && !!run.hasFollowup,
    canRoute:
      run.invokerId === myUserId &&
      !!run.routingState &&
      run.routingState !== 'general',
    canStop:
      run.invokerId === myUserId && ['queued', 'running'].includes(run.status),
    link: reply
      ? { id: sourceId, label: 'View request' }
      : run.status === 'completed' && !run.hasFollowup &&
          (!run.routingState || run.routingState === 'general')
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
