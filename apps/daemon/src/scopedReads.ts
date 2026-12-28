import {
  ConfigResponseSchema, WorkspaceDiscoveryPageSchema, WorkspaceDiscoveryReplySchema, WorkspaceSnapshotSchema, pageDiscovery,
  type DaemonConfigView, type DiscoveredWorkspace, type WorkspaceSnapshot,
} from '@lucidity/shared';
import { PAIRED_LAN_LEASE_MS } from '@lucidity/shared/paired-lan-enrollment';
import { z } from 'zod';

const repoId = z.string().min(1).max(300);
const revision = z.string().min(1).max(256);
const scope = z.object({ action: z.literal('history'), repoId, revision: revision.optional() });
const requestBase = z.strictObject({ id: z.uuidv7(), senderKind: z.literal('human').optional() });
const input = z.discriminatedUnion('kind', [
  requestBase.extend({ kind: z.literal('getConfig') }),
  requestBase.extend({ kind: z.literal('workspaces'), command: z.union([
    scope.extend({ checkout: z.literal(true) }).strict(),
    scope.extend({ workerId: z.uuidv7() }).strict(),
  ]) }),
  requestBase.extend({ kind: z.literal('discoverWorkspaces'), page: WorkspaceDiscoveryPageSchema.optional() }),
]);
const historyReply = WorkspaceSnapshotSchema.pick({ workers: true, checkout: true, runs: true, legacyMessages: true, continuationProvider: true, nextBefore: true });

export type OfflineReadPeer = { accountId: string; deviceId: string; computerId: string; protocol: number };
export const OfflineHistoryScopeSchema = z.strictObject({ repoId, revision, workerId: z.uuidv7().optional() });
export type OfflineHistoryScope = z.infer<typeof OfflineHistoryScopeSchema>;
/** What the same-Mac grant covers. It names no conversation: each read checks what is current. */
export type SameHostReadScope = { settings?: true; conversations?: true };
/** A conversation this Mac currently shows, at its current revision. */
export type OfflineConversation = OfflineHistoryScope & { label: string };
export type OfflineConversationSource = {
  list(): OfflineConversation[] | Promise<OfflineConversation[]>;
  /** Nothing for an archived, removed or unknown conversation. */
  find(target: Pick<OfflineHistoryScope, 'repoId' | 'workerId'>): OfflineHistoryScope | undefined;
  /** What a read of something no longer current throws, where a plain denial would be taken as a
   * refusal of the whole lease. */
  gone?(): OfflineReadDenied;
};
export type OfflineReadLease = OfflineReadPeer & {
  id: string;
  issuedAt: number;
  expiresAt: number;
  settings?: true;
  /** Paired LAN: the one conversation revision that was granted. */
  history?: OfflineHistoryScope;
  /** Every current conversation, honoured only by a reader that was given a conversation source. */
  conversations?: true;
};
export type OfflineReadSession = { peer: OfflineReadPeer; lease: OfflineReadLease; compatible: boolean };

export class OfflineReadDenied extends Error {
  readonly code = 'offline_read_denied';
  constructor() { super('Offline read scope denied.'); }
}

/** The leased Main has moved on. The paired peer may ask the relay, and learns nothing else. */
export class OfflineReadMoved extends OfflineReadDenied {}

/** Only an authenticated transport may supply the live session. Requests carry no authority. */
export class ScopedComputerReads {
  constructor(private readonly reads: {
    authority(): Omit<OfflineReadPeer, 'deviceId'> | undefined;
    config(): DaemonConfigView | Promise<DaemonConfigView>;
    history(scope: OfflineHistoryScope): WorkspaceSnapshot | Promise<WorkspaceSnapshot>;
    now?: () => number;
    /** The paired LAN limit unless the same-Mac reader names its own. */
    maxLeaseMs?: number;
    /** Set where another machine's clock stamps the lease. */
    clockSkewMs?: number;
    conversations?: OfflineConversationSource;
  }) {}

  async read(raw: unknown, current: () => OfflineReadSession | undefined) {
    const parsed = input.safeParse(raw);
    if (!parsed.success) throw new OfflineReadDenied();
    const request = parsed.data;
    const authorize = () => {
      const session = current();
      const authority = this.reads.authority();
      if (session?.compatible !== true || !authority) throw new OfflineReadDenied();
      const { peer, lease } = session;
      const now = (this.reads.now ?? Date.now)();
      if (peer.computerId !== authority.computerId || peer.accountId !== authority.accountId || peer.protocol !== authority.protocol ||
          peer.accountId !== lease.accountId || peer.deviceId !== lease.deviceId ||
          peer.computerId !== lease.computerId || peer.protocol !== lease.protocol || !lease.id ||
          !Number.isFinite(lease.issuedAt) || !Number.isFinite(lease.expiresAt) ||
          lease.issuedAt > now + (this.reads.clockSkewMs ?? 0) || lease.expiresAt <= now ||
          lease.expiresAt - lease.issuedAt > (this.reads.maxLeaseMs ?? PAIRED_LAN_LEASE_MS))
        throw new OfflineReadDenied();
      if (request.kind === 'getConfig') {
        if (lease.settings !== true) throw new OfflineReadDenied();
      }
      return lease;
    };
    const authorized = authorize();
    const lease = { ...authorized, history: authorized.history && { ...authorized.history } };
    const conversations = lease.conversations === true ? this.reads.conversations : undefined;
    // The conversation and revision this read may release, resolved again after the data is read.
    const granted = () => {
      if (request.kind !== 'workspaces') return;
      const { command } = request;
      const workerId = 'workerId' in command ? command.workerId : undefined;
      const scope = conversations ? conversations.find({ repoId: command.repoId, workerId }) : lease.history;
      if (conversations && (!scope || (command.revision !== undefined && command.revision !== scope.revision)))
        throw conversations.gone?.() ?? new OfflineReadDenied();
      if (!scope || !revision.safeParse(scope.revision).success || command.repoId !== scope.repoId ||
          workerId !== scope.workerId || (command.revision !== undefined && command.revision !== scope.revision))
        throw new OfflineReadDenied();
      return { repoId: scope.repoId, revision: scope.revision, ...(scope.workerId ? { workerId: scope.workerId } : {}) };
    };
    const target = granted();
    const result = request.kind === 'getConfig'
      ? ConfigResponseSchema.parse({ kind: 'config', requestId: request.id, config: await this.reads.config() })
      : request.kind === 'workspaces'
        ? { kind: 'workspaces' as const, requestId: request.id,
          snapshot: historyReply.parse(await this.reads.history({ ...target! })) }
        : await this.discover(request.id, lease.history, conversations, request.page);
    const after = authorize();
    if (after.id !== lease.id || after.accountId !== lease.accountId || after.deviceId !== lease.deviceId ||
        after.computerId !== lease.computerId || after.protocol !== lease.protocol ||
        after.issuedAt !== lease.issuedAt || after.expiresAt !== lease.expiresAt ||
        (request.kind !== 'getConfig' && (after.conversations !== lease.conversations ||
          after.history?.repoId !== lease.history?.repoId ||
          after.history?.workerId !== lease.history?.workerId || after.history?.revision !== lease.history?.revision)))
      throw new OfflineReadDenied();
    if (granted()?.revision !== target?.revision) throw conversations?.gone?.() ?? new OfflineReadDenied();
    if (result.kind === 'workspaces') {
      const { snapshot } = result;
      if (!target) throw new OfflineReadDenied();
      const worker = snapshot.workers[0];
      if (!conversations && !target.workerId && !snapshot.workers.length && snapshot.checkout?.repoId === target.repoId &&
          snapshot.checkout.revision !== target.revision) throw new OfflineReadMoved();
      if (target.workerId
        ? snapshot.checkout || snapshot.workers.length !== 1 || worker?.workerId !== target.workerId ||
          worker.repoId !== target.repoId || worker.state === 'archived' || target.revision !== '0'
        : snapshot.workers.length || snapshot.checkout?.repoId !== target.repoId || snapshot.checkout.revision !== target.revision)
        throw new OfflineReadDenied();
    }
    return result;
  }

  /** List every current conversation for the same Mac, or report the lease's own history scope
   * while it still names the current conversation. Neither opens a workspace. */
  private async discover(requestId: string, target: OfflineHistoryScope | undefined,
    conversations: OfflineConversationSource | undefined, page?: z.infer<typeof WorkspaceDiscoveryPageSchema>) {
    if (!pageDiscovery([], page)) throw new OfflineReadDenied();
    const entries: DiscoveredWorkspace[] = [];
    if (conversations) {
      for (const { repoId, workerId, revision, label } of await conversations.list())
        entries.push({ repoId, ...(workerId ? { workerId } : {}), revision, label: workspaceLabel(label) });
    } else if (target) {
      let snapshot: WorkspaceSnapshot | undefined;
      try { snapshot = await this.reads.history({ ...target }); }
      catch { /* A refused, removed or unreadable scope is not discoverable. */ }
      const worker = snapshot?.workers[0];
      if (snapshot && target.workerId) {
        if (!snapshot.checkout && snapshot.workers.length === 1 && worker?.workerId === target.workerId &&
            worker.repoId === target.repoId && worker.state !== 'archived' && target.revision === '0')
          entries.push({ repoId: target.repoId, workerId: target.workerId, label: workspaceLabel(worker.title), revision: '0' });
      } else if (snapshot && !snapshot.workers.length && snapshot.checkout?.repoId === target.repoId &&
          snapshot.checkout.revision === target.revision) {
        entries.push({ repoId: target.repoId, label: 'Main', revision: target.revision });
      }
    }
    const listed = pageDiscovery(entries, page);
    if (!listed) throw new OfflineReadDenied();
    return WorkspaceDiscoveryReplySchema.parse({ kind: 'workspaceDiscovery', requestId, ...listed });
  }
}

function workspaceLabel(title: unknown) {
  const label = typeof title === 'string' ? title.trim().slice(0, 200).trim() : '';
  return label || 'Worktree';
}
