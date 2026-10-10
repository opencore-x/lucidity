import type { AskMessage } from '@/hooks/useLucidAsk';
import type { WorkerLane } from '@/hooks/useWorktrees';

/** Use the durable request identity so rebuilding history does not create new unread replies. */
export function workerReceipt(message: AskMessage | undefined): string | undefined {
  return message && ['done', 'error', 'incomplete', 'cancelled'].includes(message.state ?? '')
    ? `${message.requestId ?? message.id}:${message.state}` : undefined;
}

export function workerNeedsAttention(lane: WorkerLane, viewing?: string | null): boolean {
  if (lane.archived || lane.workerId === viewing) return false;
  const latest = lane.messages.findLast((message) => message.role === 'lucid');
  if (latest?.approvals?.length) return true;
  const receipt = workerReceipt(latest);
  return !!receipt && latest?.state !== 'cancelled' && lane.readThrough !== receipt;
}
