import type { HistoryPageBoundary, HistoryPageStatus } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { isIncompleteReply } from './turnRecovery';

/** A canceled or queued cursor can have no row. Use the next visible verified turn. */
function boundaryIndex(rows: readonly AskMessage[], boundary: HistoryPageBoundary): number {
  const cursor = rows.findIndex(row => row.requestId === boundary.before);
  let index = cursor >= 0 ? cursor : rows.findIndex(row => row.requestId && boundary.following.has(row.requestId));
  if (index > 0 && rows[index - 1]?.handoff) index--;
  return index;
}

export function historyGapRow(rows: readonly AskMessage[], boundary?: HistoryPageBoundary): string | undefined {
  if (!boundary) return;
  const index = boundaryIndex(rows, boundary);
  if (index <= 0) return;
  for (let i = 0; i < index; i++) {
    const row = rows[i]!;
    const request = row.steering?.targetId ?? row.requestId;
    if (request && !boundary.connected.has(request) && (row.replySourceId || row.linkedAgentReply || row.state === 'done'))
      return rows[index]!.id;
  }
}

/** Only search past the head for receipts on the older side of its coverage. */
export function hasEarlierIncompleteReply(rows: readonly AskMessage[], boundary?: HistoryPageBoundary): boolean {
  if (!boundary) return false;
  const end = boundaryIndex(rows, boundary);
  for (let i = 0; i < end; i++) {
    const row = rows[i]!;
    if (row.requestId && isIncompleteReply(row) && !boundary.connected.has(row.requestId)) return true;
  }
  return false;
}

export function historyGapLabel(status: HistoryPageStatus) {
  return status === 'error' ? 'Retry missing messages'
    : status === 'loading' ? 'Loading missing messages…' : 'Load missing messages';
}
