import { CodeReadRoutes, WorkspaceSnapshotSchema, type CodeReadRequest, type CodeReadResult, type CodeReadScope } from '@lucidity/shared';
import {
  matchesPairedLanHistoryScope, PairedLanReadError, samePairedLanScope, throwIfLanReadAborted,
} from '@lucidity/shared/paired-lan-reads';
import { uuidv7 } from 'uuidv7';
import type { LanGrant } from './pairedLanGrant';
import { localKeyUnavailable, localNetworkDenied, MobileLanKeyUnavailable, MobileLanPermissionDenied,
  probeMobileLanReadRoute, retireMobileLanReadRoute,
  type MobileLanEnrollment, type MobileLanTransport } from './pairedLanReadRoute';

export type MobileLanSelection = { enrollment: MobileLanEnrollment; transport: MobileLanTransport };

export type MobileLanOwner = {
  /** What the applied lease covers. Nothing else is asked of the computer. */
  granted(): LanGrant | undefined;
  /** The lease that renewed `held`, once a renewal in progress ends. Nothing after a withdrawal. */
  replacement(held: LanGrant, signal: AbortSignal): Promise<LanGrant | undefined>;
  select(scope: CodeReadScope, signal: AbortSignal): Promise<MobileLanSelection>;
  subscribe(invalidate: () => void): () => void;
};

type Relay = {
  pair: Parameters<CodeReadRoutes['read']>[1]['pair'];
  read(request: CodeReadRequest, signal: AbortSignal): Promise<CodeReadResult>;
};
type PreparedSelection = MobileLanSelection & { leaseExpiresAt?: number };
/** `asked` says the read took the LAN path, so a renewal can have ended it. */
type Attempt = { result: CodeReadResult; asked?: true };

const retired = { state: 'denied', reason: 'The paired LAN selection changed.' } as const;
const denied = { state: 'denied', reason: 'The paired LAN selection could not be verified.' } as const;
const historyScope = WorkspaceSnapshotSchema.pick({ checkout: true, workers: true });
const historyMismatch = { state: 'denied', reason: 'The history response did not match the requested workspace and revision.' } as const;
const uncovered = { state: 'denied', reason: 'Could not verify the paired LAN read.' } as const;
/** The native module would not select an enrollment, so nothing was sent. */
const unselected = { state: 'refused' } as const;
type Prepared = CodeReadResult<PreparedSelection> | typeof unselected;
/** How long an open relay serves reads before a failed lookup is tried again. */
const LOOKUP_RETRY_MS = 30_000;

/** `outside` has a usable lease that does not cover the read. `none` has no usable lease. */
function lanCoverage(request: CodeReadRequest, scope: CodeReadScope, grant?: LanGrant) {
  if (!grant || !samePairedLanScope(grant.scope, scope) || grant.current?.() === false || grant.expiresAt <= Date.now()) return 'none';
  if (request.kind === 'getConfig') return grant.read.settings ? 'covered' : 'outside';
  if (grant.read.conversations) return 'covered';
  if (request.kind === 'discoverWorkspaces') return 'outside';
  const { command } = request;
  const { history } = grant.read;
  return history && history.repoId === command.repoId &&
    history.workerId === ('workerId' in command ? command.workerId : undefined) &&
    (command.revision === undefined || command.revision === history.revision) ? 'covered' : 'outside';
}

/** Presence verified on the open relay names the computer these reads are bound to. */
function relayServes(relay: Relay, scope: CodeReadScope) {
  const pair = relay.pair();
  return pair?.computerId === scope.computerId && pair.protocol === scope.protocol;
}

function matchedHistory(request: CodeReadRequest, result: CodeReadResult, archived: boolean): CodeReadResult {
  if (request.kind !== 'workspaces' || result.state !== 'ready') return result;
  if (result.value.kind !== 'workspaces') return historyMismatch;
  const snapshot = historyScope.safeParse(result.value.snapshot);
  return snapshot.success && matchesPairedLanHistoryScope(request.command, snapshot.data, archived) ? result : historyMismatch;
}

/** A signal that ends with either the caller or the binding it was made under. */
function boundRead(lifetime: AbortSignal, signal?: AbortSignal) {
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
  return {
    signal: controller.signal,
    interrupted,
    release() {
      signal?.removeEventListener('abort', abort);
      lifetime.removeEventListener('abort', abort);
    },
  };
}

export class MobileLanReads {
  private scope?: CodeReadScope;
  /** Ends with the native selection, which a renewed lease or another network replaces. */
  private lifetime = new AbortController();
  /** Ends only when the computer, account or foreground state changes. */
  private target = new AbortController();
  private selection?: Promise<Prepared>;
  private lookupFailedAt?: number;
  private localNetworkBlocked = false;
  private preparing = 0;
  private foreground = true;
  private readonly unsubscribe: () => void;

  constructor(private readonly routes: CodeReadRoutes, private readonly owner: MobileLanOwner) {
    this.unsubscribe = owner.subscribe(() => this.reselect());
  }

  bind(scope?: CodeReadScope) {
    const current = this.scope;
    if (!scope && !current) return;
    if (scope && current && scope.accountId === current.accountId && scope.deviceId === current.deviceId &&
        scope.computerId === current.computerId && scope.protocol === current.protocol) return;
    this.scope = scope;
    this.retire();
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
    this.retire();
  }

  close() {
    this.unsubscribe();
    this.bind();
  }

  private retire() {
    const previous = this.target;
    this.target = new AbortController();
    this.reselect();
    previous.abort();
  }

  private reselect() {
    const previous = this.lifetime;
    this.lifetime = new AbortController();
    this.selection = undefined;
    this.lookupFailedAt = undefined;
    this.localNetworkBlocked = false;
    this.preparing = 0;
    this.routes.bind();
    retireMobileLanReadRoute(this.routes);
    this.routes.bind(this.scope);
    previous.abort();
  }

  /** Remember a lookup that found nothing, so it does not delay every read the relay can serve. */
  private watched(transport: MobileLanTransport, lifetime: AbortSignal): MobileLanTransport {
    const grant = this.owner.granted();
    const check = () => {
      if (grant?.current?.() === false) throw new PairedLanReadError('denied');
    };
    const note = (found: boolean) => {
      if (!lifetime.aborted) this.lookupFailedAt = found ? undefined : Date.now();
    };
    return {
      async post(...args) {
        check();
        const result = await transport.post(...args);
        check();
        if (!lifetime.aborted && !args[3].aborted && (result.status === 401 || result.status === 403)) grant?.refused?.();
        return result;
      },
      async resolveLocal(hostname, signal) {
        check();
        try {
          const addresses = await transport.resolveLocal(hostname, signal);
          note(addresses.length > 0);
          return addresses;
        } catch (error) {
          // A denial is not a slow lookup. The probe keeps it, and it ends the read.
          if (!signal.aborted && !(error instanceof PairedLanReadError && error.code === 'denied')) note(false);
          throw error;
        }
      },
    };
  }

  private async prepare(scope: CodeReadScope, signal: AbortSignal): Promise<Prepared> {
    let selection: MobileLanSelection;
    try {
      selection = await this.owner.select(scope, signal);
    } catch (error) {
      if (signal.aborted) return retired;
      // Ask again on the next read. The native module may only be starting up.
      this.selection = undefined;
      if (error instanceof MobileLanPermissionDenied) return localNetworkDenied;
      if (error instanceof MobileLanKeyUnavailable) return localKeyUnavailable;
      return unselected;
    }
    try {
      if (signal.aborted) return retired;
      const result = await probeMobileLanReadRoute(this.routes, selection.enrollment,
        this.watched(selection.transport, signal), signal);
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

  /** A relay read needs no lease, so only the caller or a change of target ends it. */
  private async readOverRelay(request: CodeReadRequest, scope: CodeReadScope, relay: Relay,
    signal?: AbortSignal): Promise<CodeReadResult> {
    const lifetime = this.target.signal;
    const reading = boundRead(lifetime, signal);
    const routes = new CodeReadRoutes();
    routes.bind(scope);
    try {
      const result = await Promise.race([routes.read(request, {
        pair: relay.pair,
        read: async read => matchedHistory(read, await relay.read(read, reading.signal), true),
      }, reading.signal), reading.interrupted]);
      if (signal) throwIfLanReadAborted(signal);
      return lifetime.aborted ? retired : result;
    } catch (error) {
      if (lifetime.aborted) return retired;
      throw error;
    } finally {
      reading.release();
    }
  }

  /** A renewal ends a read that is in flight. Ask once more under the new lease and drop the old answer. */
  async read(request: CodeReadRequest, relay: Relay, signal?: AbortSignal): Promise<CodeReadResult> {
    const scope = this.scope;
    const held = this.owner.granted();
    const target = this.target.signal;
    const first = await this.attempt(request, relay, signal);
    if (first.result.state !== 'denied' || !first.asked || !held || !scope || target.aborted) return first.result;
    const waiting = boundRead(target, signal);
    let renewed: LanGrant | typeof retired | undefined;
    try {
      renewed = await Promise.race([this.owner.replacement(held, waiting.signal), waiting.interrupted]);
    } finally {
      waiting.release();
    }
    if (signal) throwIfLanReadAborted(signal);
    if (target.aborted) return retired;
    if (!renewed || 'state' in renewed) return first.result;
    // Anything but the binding ending here is the computer's own refusal, which never reaches the relay.
    const ended = first.result === retired;
    if (!ended && lanCoverage(request, scope, renewed) !== 'covered') return first.result;
    // A new ID keeps a late reply to the old request from answering this one.
    const { result } = await this.attempt({ ...request, id: uuidv7() },
      ended ? relay : { pair: () => undefined, read: relay.read }, signal);
    return result.state === 'ready' ? { state: 'ready', value: { ...result.value, requestId: request.id } } : result;
  }

  private async attempt(request: CodeReadRequest, relay: Relay, signal?: AbortSignal): Promise<Attempt> {
    if (signal) throwIfLanReadAborted(signal);
    const scope = this.scope;
    if (!scope || !this.foreground) return { result: retired };
    const coverage = lanCoverage(request, scope, this.owner.granted());
    // The computer is asked only for what the lease covers. The relay authorizes everything else itself.
    if (coverage !== 'covered') {
      if (relayServes(relay, scope)) return { result: await this.readOverRelay(request, scope, relay, signal) };
      return { result: coverage === 'outside' ? uncovered : denied };
    }
    const readWithPermissionOff = async (): Promise<Attempt> => {
      this.localNetworkBlocked = true;
      return { result: relayServes(relay, scope)
        ? await this.readOverRelay(request, scope, relay, signal) : localNetworkDenied };
    };
    const readWithoutLocalKey = async (): Promise<Attempt> => {
      this.selection = undefined;
      return { result: relayServes(relay, scope)
        ? await this.readOverRelay(request, scope, relay, signal) : localKeyUnavailable };
    };
    if (this.localNetworkBlocked) return readWithPermissionOff();
    if (this.lookupFailedAt !== undefined && Date.now() - this.lookupFailedAt < LOOKUP_RETRY_MS &&
        relayServes(relay, scope)) return { result: await this.readOverRelay(request, scope, relay, signal) };
    const lifetime = this.lifetime.signal;
    const reading = boundRead(lifetime, signal);
    let preparing = true;
    this.preparing++;
    try {
      this.selection ??= this.prepare(scope, lifetime);
      const selected = await Promise.race([this.selection, reading.interrupted]);
      if (signal) throwIfLanReadAborted(signal);
      if (lifetime.aborted) return { result: retired, asked: true };
      preparing = false;
      this.preparing--;
      if (selected.state === 'refused') {
        // A lease withdrawn while the module was asked ends the read.
        if (lanCoverage(request, scope, this.owner.granted()) !== 'covered') return { result: retired, asked: true };
        return { result: relayServes(relay, scope) ? await this.readOverRelay(request, scope, relay, signal) : denied };
      }
      if (selected === localNetworkDenied) return readWithPermissionOff();
      if (selected === localKeyUnavailable) return readWithoutLocalKey();
      if (selected.state !== 'ready') return { result: selected, asked: true };
      const currentSelection = async () => {
        if (reading.signal.aborted || (selected.value.leaseExpiresAt ?? Infinity) <= Date.now()) return false;
        const current = await this.owner.select(scope, reading.signal).catch(() => undefined);
        return !reading.signal.aborted && current?.enrollment.identityHandle === selected.value.enrollment.identityHandle &&
          (selected.value.leaseExpiresAt ?? Infinity) > Date.now();
      };
      const result = await Promise.race([this.routes.read(request, {
        pair: relay.pair,
        read: async read => {
          // Recheck native authority before falling back from genuine unreachability.
          if (!await currentSelection()) return retired;
          const result = await relay.read(read, reading.signal);
          if (!await currentSelection()) return retired;
          return matchedHistory(read, result, false);
        },
      }, reading.signal), reading.interrupted]);
      if (signal) throwIfLanReadAborted(signal);
      if (lifetime.aborted) return { result: retired, asked: true };
      if (result === localNetworkDenied) return readWithPermissionOff();
      if (result === localKeyUnavailable) return readWithoutLocalKey();
      return { result, asked: true };
    } catch (error) {
      if (lifetime.aborted) return { result: retired, asked: true };
      throw error;
    } finally {
      if (preparing && !lifetime.aborted) this.preparing--;
      // A cancelled last waiter must stop discovery and any probe it started.
      if (signal?.aborted && !lifetime.aborted && this.preparing === 0 && preparing) this.reselect();
      reading.release();
    }
  }
}
