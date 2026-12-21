import type { HistoryRetainedRange, WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { workerHistory } from './workerHistory';

export interface CheckoutContext {
  computerId: string;
  revision: string;
  legacyImport?: { messages: AskMessage[]; resume?: string; attempted?: boolean };
}

export function checkoutCacheMatches(snapshot: WorkspaceSnapshot, context: CheckoutContext | undefined, computerId: string): boolean {
  return context
    ? context.computerId === computerId && context.revision === snapshot.checkout?.revision
    : snapshot.checkout?.revision === '0';
}

export function checkoutMessages(snapshot: WorkspaceSnapshot, cached: AskMessage[], context: CheckoutContext | undefined, computerId: string, retained?: HistoryRetainedRange): AskMessage[] {
  return workerHistory(snapshot, checkoutCacheMatches(snapshot, context, computerId) ? cached : [], computerId, retained);
}

export async function loadWorkspaceHistory(
  fetch: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>,
  command: WorkspaceCommand,
  initial?: WorkspaceSnapshot,
  onPage?: (snapshot: WorkspaceSnapshot) => boolean | void,
): Promise<WorkspaceSnapshot> {
  let page = initial ?? await fetch(command);
  let complete = { ...page, runs: [...(page.runs ?? [])] };
  const cursors = new Set<string>();
  // Show the newest page (and subscribe to its active turns) before older pages
  // finish. A slow archive must not hold the current conversation behind it.
  if (onPage?.(complete) === false) return complete;
  while (page.nextBefore) {
    if (cursors.has(page.nextBefore)) throw new Error('Conversation history did not advance. Reconnect and try again.');
    cursors.add(page.nextBefore);
    page = await fetch({ ...command, open: undefined, before: page.nextBefore });
    if (page.checkout?.revision !== complete.checkout?.revision)
      throw new Error('This conversation was cleared while loading. Refresh its history.');
    complete = { ...complete, runs: [...(page.runs ?? []), ...complete.runs], nextBefore: page.nextBefore };
    if (onPage?.(complete) === false) return complete;
  }
  return { ...complete, nextBefore: undefined };
}
