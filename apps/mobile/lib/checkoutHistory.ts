import type { WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { workerHistory } from './workerHistory';

export interface CheckoutContext { computerId: string; revision: string }

export function checkoutCacheMatches(snapshot: WorkspaceSnapshot, context: CheckoutContext | undefined, computerId: string): boolean {
  return context
    ? context.computerId === computerId && context.revision === snapshot.checkout?.revision
    : snapshot.checkout?.revision === '0';
}

export function checkoutMessages(snapshot: WorkspaceSnapshot, cached: AskMessage[], context: CheckoutContext | undefined, computerId: string): AskMessage[] {
  return workerHistory(snapshot, checkoutCacheMatches(snapshot, context, computerId) ? cached : []);
}

export async function loadWorkspaceHistory(
  fetch: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>,
  command: WorkspaceCommand,
  initial?: WorkspaceSnapshot,
): Promise<WorkspaceSnapshot> {
  let page = initial ?? await fetch({ ...command, ...(command.checkout && command.action === 'history' && !command.before ? { open: true } : {}) });
  const complete = { ...page, runs: [...(page.runs ?? [])] };
  const cursors = new Set<string>();
  while (page.nextBefore) {
    if (cursors.has(page.nextBefore)) throw new Error('Conversation history did not advance. Reconnect and try again.');
    cursors.add(page.nextBefore);
    page = await fetch({ ...command, before: page.nextBefore });
    if (page.checkout?.revision !== complete.checkout?.revision)
      throw new Error('This conversation was cleared while loading. Refresh its history.');
    complete.runs = [...(page.runs ?? []), ...complete.runs];
  }
  return { ...complete, nextBefore: undefined };
}
