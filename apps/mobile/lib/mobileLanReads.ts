import { WorkspaceSnapshotSchema, type CodeReadRequest, type CodeReadResult, type CodeReadRoutes, type CodeReadScope } from '@lucidity/shared';
import { matchesPairedLanHistoryScope, throwIfLanReadAborted } from '@lucidity/shared/paired-lan-reads';
import { probeMobileLanReadRoute, retireMobileLanReadRoute, type MobileLanEnrollment, type MobileLanTransport } from './pairedLanReadRoute';

export type MobileLanSelection = { enrollment: MobileLanEnrollment; transport: MobileLanTransport };

export type MobileLanOwner = {
  select(scope: CodeReadScope, signal: AbortSignal): Promise<MobileLanSelection>;
  subscribe(invalidate: () => void): () => void;
};

type Relay = {
  pair: Parameters<CodeReadRoutes['read']>[1]['pair'];
  read(request: CodeReadRequest, signal: AbortSignal): Promise<CodeReadResult>;
};
type PreparedSelection = MobileLanSelection & { leaseExpiresAt?: number };

const retired = { state: 'denied', reason: 'The paired LAN selection changed.' } as const;
const denied = { state: 'denied', reason: 'The paired LAN selection could not be verified.' } as const;
const historyScope = WorkspaceSnapshotSchema.pick({ checkout: true, workers: true });
const historyMismatch = { state: 'denied', reason: 'The history response did not match the requested workspace and revision.' } as const;

export class MobileLanReads {
  private scope?: CodeReadScope;
  private lifetime = new AbortController();
  private selection?: Promise<CodeReadResult<PreparedSelection>>;
  private preparing = 0;
  private foreground = true;
  private readonly unsubscribe: () => void;

  constructor(private readonly routes: CodeReadRoutes, private readonly owner: MobileLanOwner) {
    this.unsubscribe = owner.subscribe(() => this.invalidate());
  }

  bind(scope?: CodeReadScope) {
    const current = this.scope;
    if (!scope && !current) return;
    if (scope && current && scope.accountId === current.accountId && scope.deviceId === current.deviceId &&
        scope.computerId === current.computerId && scope.protocol === current.protocol) return;
    this.scope = scope;
    this.invalidate();
  }

  get bound() {
    return !!this.scope;
  }

  /** A computer that drops off the relay reports no runtime. Keep its own binding, which
   * presence alone never creates or widens. The native lease still limits every read. */
  retain(computerId?: string) {
    if (!computerId || this.scope?.computerId !== computerId) this.bind();
  }

  setForeground(foreground: boolean) {
    if (this.foreground === foreground) return;
    this.foreground = foreground;
    this.invalidate();
  }

  close() {
    this.unsubscribe();
    this.bind();
  }

  private invalidate() {
    const previous = this.lifetime;
    this.lifetime = new AbortController();
    this.selection = undefined;
    this.preparing = 0;
    this.routes.bind();
    retireMobileLanReadRoute(this.routes);
    this.routes.bind(this.scope);
    previous.abort();
  }

  private async prepare(scope: CodeReadScope, signal: AbortSignal): Promise<CodeReadResult<PreparedSelection>> {
    try {
      const selection = await this.owner.select(scope, signal);
      if (signal.aborted) return retired;
      const result = await probeMobileLanReadRoute(this.routes, selection.enrollment, selection.transport, signal);
      if (signal.aborted) return retired;
      if (result.state === 'denied') return result;
      // The lease is cached only for a verified session. With no reachable peer,
      // a later read discovers addresses again instead of caching an outage.
      if (result.state === 'unavailable') this.selection = undefined;
      return { state: 'ready', value: { ...selection, leaseExpiresAt: result.state === 'ready' ? result.value.expiresAt : undefined } };
    } catch {
      return signal.aborted ? retired : denied;
    }
  }

  async read(request: CodeReadRequest, relay: Relay, signal?: AbortSignal): Promise<CodeReadResult> {
    if (signal) throwIfLanReadAborted(signal);
    const scope = this.scope;
    if (!scope || !this.foreground) return retired;
    const lifetime = this.lifetime.signal;
    const controller = new AbortController();
    // The supervisor calls the DOM method, which React Native's signal omits.
    if (!controller.signal.throwIfAborted) Object.defineProperty(controller.signal, 'throwIfAborted', {
      value: () => throwIfLanReadAborted(controller.signal),
    });
    const abort = () => controller.abort(signal?.reason);
    const interrupted = new Promise<typeof retired>(resolve => {
      controller.signal.addEventListener('abort', () => resolve(retired), { once: true });
    });
    signal?.addEventListener('abort', abort, { once: true });
    lifetime.addEventListener('abort', abort, { once: true });
    let preparing = true;
    this.preparing++;
    try {
      this.selection ??= this.prepare(scope, lifetime);
      const selected = await Promise.race([this.selection, interrupted]);
      if (signal) throwIfLanReadAborted(signal);
      if (lifetime.aborted) return retired;
      preparing = false;
      this.preparing--;
      if (selected.state !== 'ready') return selected;
      const currentSelection = async () => {
        if (controller.signal.aborted || (selected.value.leaseExpiresAt ?? Infinity) <= Date.now()) return false;
        const current = await this.owner.select(scope, controller.signal).catch(() => undefined);
        return !controller.signal.aborted && current?.enrollment.identityHandle === selected.value.enrollment.identityHandle &&
          (selected.value.leaseExpiresAt ?? Infinity) > Date.now();
      };
      const result = await Promise.race([this.routes.read(request, {
        pair: relay.pair,
        read: async read => {
          // Recheck native authority before falling back from genuine unreachability.
          if (!await currentSelection()) return retired;
          const result = await relay.read(read, controller.signal);
          if (!await currentSelection()) return retired;
          if (read.kind === 'workspaces' && result.state === 'ready') {
            if (result.value.kind !== 'workspaces') return historyMismatch;
            const scope = historyScope.safeParse(result.value.snapshot);
            if (!scope.success || !matchesPairedLanHistoryScope(read.command, scope.data)) return historyMismatch;
          }
          return result;
        },
      }, controller.signal), interrupted]);
      if (signal) throwIfLanReadAborted(signal);
      return lifetime.aborted ? retired : result;
    } catch (error) {
      if (lifetime.aborted) return retired;
      throw error;
    } finally {
      if (preparing && !lifetime.aborted) this.preparing--;
      // A cancelled last waiter must stop discovery and any probe it started.
      if (signal?.aborted && !lifetime.aborted && this.preparing === 0 && preparing) this.invalidate();
      signal?.removeEventListener('abort', abort);
      lifetime.removeEventListener('abort', abort);
    }
  }
}
