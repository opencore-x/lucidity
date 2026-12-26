import { z } from 'zod';
import { isContinuationNotice } from '@lucidity/shared';
import type { QueuedPrompt, QueueMove, Workspace } from './protocol.js';

const requestId = z.uuidv7();

/** Only waiting messages have positions. Legacy and unacknowledged messages
 * retain their relative order behind any positioned rows. */
export function sortWaitingQueue(queue: QueuedPrompt[]) {
  queue.sort((a, b) => (a.queuePosition ?? Infinity) - (b.queuePosition ?? Infinity));
}

/** Hides the notices that hand an agent its replies. A held queue shows them, so whatever is holding it can be seen and removed. */
export function visibleQueue({ queue, queuePaused, reviewRequestId }: Pick<Workspace, 'queue'> & Partial<Pick<Workspace, 'queuePaused' | 'reviewRequestId'>>) {
  return queuePaused || reviewRequestId ? queue : queue.filter(row => row.delivery || !isContinuationNotice(row.agentHandoff));
}

/** A push can arrive one row at a time. Never submit a partial permutation. */
export function confirmedOrder(queue: readonly QueuedPrompt[]): string[] | undefined {
  if (!queue.length || queue.some((row, index) => row.queuePosition !== index ||
    row.pending || row.delivery || !requestId.safeParse(row.id).success)) return;
  const ids = queue.map(row => row.id);
  if (new Set(ids).size === ids.length) return ids;
}

// Ordinary linked replies move by waiting ID like human prompts. An approved
// team request must keep its position, so it blocks the whole permutation.
export function movableOrder(queue: readonly QueuedPrompt[]) {
  if (queue.length < 2 || queue.some(row => row.agentHandoff?.kind === 'team-request')) return;
  return confirmedOrder(queue);
}

export function sameOrder(actual: readonly string[] | undefined, expected: unknown): boolean {
  return !!actual && Array.isArray(expected) && actual.length === expected.length &&
    actual.every((id, index) => id === expected[index]);
}

export function validateMove(queue: readonly QueuedPrompt[], input: Record<string, unknown>) {
  const expectedOrder = movableOrder(queue);
  const { targetId, beforeId } = input;
  if (!expectedOrder || !sameOrder(expectedOrder, input.expectedOrder) ||
      typeof targetId !== 'string' || !expectedOrder.includes(targetId))
    throw new Error('The queue changed. Check the order and try again.');
  const result = expectedOrder.filter(id => id !== targetId);
  if (beforeId !== undefined && (typeof beforeId !== 'string' || !result.includes(beforeId)))
    throw new Error('Choose a different waiting message.');
  result.splice(beforeId === undefined ? result.length : result.indexOf(beforeId), 0, targetId);
  if (sameOrder(result, expectedOrder)) throw new Error('This message is already in that position.');
  const move: QueueMove = { targetId, expectedOrder, ...(beforeId === undefined ? {} : { beforeId }) };
  return { move, result };
}
