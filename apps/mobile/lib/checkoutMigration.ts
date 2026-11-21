import type { WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { checkoutCacheMatches, type CheckoutContext } from './checkoutHistory';

/** A successful observer read is not confirmation that local history was imported. */
export async function readCheckoutHead(options: {
  command: WorkspaceCommand;
  fetch: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>;
  active: () => boolean;
  canImport: () => boolean;
  computerId: string;
  context?: CheckoutContext;
  cached: AskMessage[];
  resume?: string;
  preserve: (context: CheckoutContext) => Promise<void>;
}): Promise<{ snapshot: WorkspaceSnapshot; context: CheckoutContext } | undefined> {
  const { command, fetch, active, computerId } = options;
  if (!active()) return;
  let snapshot = await fetch(command);
  if (!active()) return;
  const matches = checkoutCacheMatches(snapshot, options.context, computerId);
  let legacyImport = matches ? options.context?.legacyImport : undefined;
  if (matches && !options.context && (options.cached.length || options.resume))
    legacyImport = { messages: options.cached.map(message => ({ ...message })), resume: options.resume };
  const context = (): CheckoutContext => ({ computerId, revision: snapshot.checkout!.revision,
    ...(legacyImport ? { legacyImport } : {}) });
  if (legacyImport) {
    const saved = new Map(snapshot.legacyMessages?.map(message => [message.id, message]));
    const confirmed = legacyImport.messages.length
      ? legacyImport.messages.every(message => {
        const remote = saved.get(message.id);
        return remote?.role === message.role && remote.text === message.text;
      })
      : snapshot.checkout?.resume === legacyImport.resume;
    if (confirmed) legacyImport = undefined;
  }
  if (legacyImport && !legacyImport.attempted && options.canImport()) {
    legacyImport = { ...legacyImport, attempted: true };
    // Persist before dispatch so a lost acknowledgement or app restart cannot
    // turn a later history refresh into an automatic replay of this write.
    try { await options.preserve(context()); }
    catch (error) {
      // This write was never sent. Keep it eligible if local persistence recovers.
      legacyImport = { ...legacyImport, attempted: false };
      await options.preserve(context()).catch(() => {});
      throw error;
    }
    if (!active()) return;
    if (!options.canImport()) {
      legacyImport = { ...legacyImport, attempted: false };
      await options.preserve(context());
    } else {
      snapshot = await fetch({ action: 'import', checkout: true, repoId: command.repoId,
        revision: snapshot.checkout!.revision, legacy: { messages: legacyImport.messages.map(message => ({ ...message })), resume: legacyImport.resume } });
      if (!active()) return;
      legacyImport = undefined;
    }
  }
  return active() ? { snapshot, context: context() } : undefined;
}
