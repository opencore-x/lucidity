import type { HistoryPageBoundary, HistoryPageStatus } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';

/** Locate the missing cursor in display order. A canceled or still queued
 * cursor turn might have no row, so use the next visible verified turn then. */
export function historyGapRow(rows: readonly AskMessage[], boundary?: HistoryPageBoundary): string | undefined {
  if (!boundary) return;
  const cursor = rows.findIndex(row => row.requestId === boundary.before);
  let index = cursor >= 0 ? cursor : rows.findIndex(row => row.requestId && boundary.following.has(row.requestId));
  if (index > 0 && rows[index - 1]?.handoff) index--;
  if (index <= 0) return;
  for (let i = 0; i < index; i++) {
    const row = rows[i]!;
    const request = row.steering?.targetId ?? row.requestId;
    if (request && !boundary.connected.has(request) && (row.replySourceId || row.linkedAgentReply || row.state === 'done'))
      return rows[index]!.id;
  }
}

export function historyGapLabel(status: HistoryPageStatus) {
  return status === 'error' ? 'Retry missing messages'
    : status === 'loading' ? 'Loading missing messages…' : 'Load missing messages';
}
