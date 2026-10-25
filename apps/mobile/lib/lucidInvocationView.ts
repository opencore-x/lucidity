import type { LucidInvocation } from '@lucidity/shared';

export function lucidStatusText(run: LucidInvocation, detail: string | null,
  mine: boolean, author: string, hasReplyLink: boolean) {
  const titles = {
    queued: 'Lucid is waiting', running: 'Lucid is working',
    completed: run.hasPrivateReply ? 'Private reply ready' : hasReplyLink ? 'Lucid replied' : 'Lucid finished',
    stopped: 'Lucid stopped', failed: 'Lucid couldn’t reply', invalidated: 'Lucid couldn’t continue',
  };
  const standardDetails: Record<string, string | null> = {
    'Waiting for your computer. Lucid will start when it connects.': mine
      ? 'Starts when your computer connects.' : `Starts when ${author}’s computer connects.`,
    'Lucid is working on this request.': null,
    'Lucid replied below.': null,
    'Your private reply is ready.': null,
    'Stopped. Lucid will not publish a reply.': null,
  };
  return { title: titles[run.status], detail: detail && Object.hasOwn(standardDetails, detail) ? standardDetails[detail] : detail };
}

export function lucidInvocationView(
  run: LucidInvocation,
  rowId: string,
  myUserId: string | null,
) {
  const sourceId =
    run.source.kind === 'comment' ? run.source.commentId : run.source.messageId;
  const visible = run.invokerId === myUserId;
  const reply = rowId === (run.sharedReplyId ?? run.replyId);
  return {
    visible,
    reply,
    canOpenPrivate: visible && !!run.hasPrivateReply,
    canFollowup: run.invokerId === myUserId && !!run.hasFollowup,
    canRoute:
      run.invokerId === myUserId &&
      !!run.routingState &&
      run.routingState !== 'general',
    canStop:
      run.invokerId === myUserId && ['queued', 'running'].includes(run.status),
    link: !visible ? null : reply
      ? { id: sourceId, label: 'View request' }
      : run.status === 'completed' && !run.hasPrivateReply && !run.hasFollowup &&
          (!run.routingState || run.routingState === 'general')
        ? { id: run.replyId, label: 'View Lucid reply' }
        : null,
    detail: !visible || reply ? null : run.detail,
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
