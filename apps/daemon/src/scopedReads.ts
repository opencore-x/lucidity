import { ConfigResponseSchema, WorkspaceSnapshotSchema, type DaemonConfigView, type WorkspaceSnapshot } from '@lucidity/shared';
import { z } from 'zod';

export const OFFLINE_READ_LEASE_MS = 5 * 60_000;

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
]);
const historyReply = WorkspaceSnapshotSchema.pick({ workers: true, checkout: true, runs: true, legacyMessages: true, continuationProvider: true });

export type OfflineReadPeer = { accountId: string; deviceId: string; computerId: string; protocol: number };
export const OfflineHistoryScopeSchema = z.strictObject({ repoId, revision, workerId: z.uuidv7().optional() });
export type OfflineHistoryScope = z.infer<typeof OfflineHistoryScopeSchema>;
export type OfflineReadLease = OfflineReadPeer & {
  id: string;
  issuedAt: number;
  expiresAt: number;
  settings?: true;
  history?: OfflineHistoryScope;
};
export type OfflineReadSession = { peer: OfflineReadPeer; lease: OfflineReadLease; compatible: boolean };

export class OfflineReadDenied extends Error {
  readonly code = 'offline_read_denied';
  constructor() { super('Offline read scope denied.'); }
}

/** Only an authenticated transport may supply the live session. Requests carry no authority. */
export class ScopedComputerReads {
  constructor(private readonly reads: {
    authority(): Omit<OfflineReadPeer, 'deviceId'> | undefined;
    config(): DaemonConfigView | Promise<DaemonConfigView>;
    history(scope: OfflineHistoryScope): WorkspaceSnapshot | Promise<WorkspaceSnapshot>;
    now?: () => number;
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
          lease.issuedAt > now || lease.expiresAt <= now || lease.expiresAt - lease.issuedAt > OFFLINE_READ_LEASE_MS)
        throw new OfflineReadDenied();
      if (request.kind === 'getConfig') {
        if (lease.settings !== true) throw new OfflineReadDenied();
      } else {
        const { command } = request;
        if (!lease.history || !revision.safeParse(lease.history.revision).success || command.repoId !== lease.history.repoId ||
            ('workerId' in command ? command.workerId : undefined) !== lease.history.workerId ||
            (command.revision !== undefined && command.revision !== lease.history.revision)) throw new OfflineReadDenied();
      }
      return lease;
    };
    const authorized = authorize();
    const lease = { ...authorized, history: authorized.history && { ...authorized.history } };
    const result = request.kind === 'getConfig'
      ? ConfigResponseSchema.parse({ kind: 'config', requestId: request.id, config: await this.reads.config() })
      : { kind: 'workspaces' as const, requestId: request.id,
        snapshot: historyReply.parse(await this.reads.history(lease.history!)) };
    const after = authorize();
    if (after.id !== lease.id || after.accountId !== lease.accountId || after.deviceId !== lease.deviceId ||
        after.computerId !== lease.computerId || after.protocol !== lease.protocol ||
        after.issuedAt !== lease.issuedAt || after.expiresAt !== lease.expiresAt ||
        (request.kind === 'workspaces' && after.history?.revision !== lease.history?.revision)) throw new OfflineReadDenied();
    if (result.kind === 'workspaces') {
      const { snapshot } = result;
      const target = lease.history!;
      const worker = snapshot.workers[0];
      if (target.workerId
        ? snapshot.checkout || snapshot.workers.length !== 1 || worker?.workerId !== target.workerId ||
          worker.repoId !== target.repoId || worker.state === 'archived' || target.revision !== '0'
        : snapshot.workers.length || snapshot.checkout?.repoId !== target.repoId || snapshot.checkout.revision !== target.revision)
        throw new OfflineReadDenied();
    }
    return result;
  }
}
