import type { ComputerPresence } from '@lucidity/shared';
import {
  loadLanClientPairing, type LanClientSelection, type pairedLanClientEnrollment,
} from '@lucidity/shared/paired-lan-client-enrollment';
import type { pairedLanClientStore } from '@lucidity/shared/paired-lan-client-store';
import { pairedLanControlClient, type LanControlIdentity } from '@lucidity/shared/paired-lan-control-client';
import { LanOffer, pairedLanLeaseLive, sameLanPair, sameLanRead, sameLanWrite, type LanPair } from '@lucidity/shared/paired-lan-enrollment';
import { appliedLanGrant } from './pairedLanGrant';
import type { LanLeaseClock, OfflineSelection } from './pairedLanOfflineEnrollment';

/** The native module's key and enrollment operations. Private keys stay behind it. */
export type PairedLanKeys = {
  prepareIdentity(): Promise<{ handle: string; publicKey: string }>;
  signIdentity(handle: string, message: string): Promise<string>;
  installIdentity(handle: string, enrollment: string, account: string, device: string, computer: string,
    protocol: number): Promise<boolean>;
  matchesIdentity(handle: string, enrollment: string, account: string, device: string, computer: string,
    protocol: number): Promise<boolean>;
  discardIdentity(handle: string): Promise<void>;
  applyEnrollment(revision: number, handle: string, enrollment: string, account: string, device: string,
    computer: string, protocol: number): Promise<boolean>;
  withdrawEnrollment(revision: number): boolean;
  leaseClock?(): LanLeaseClock | null;
};

export type PairedLanConversation = Readonly<{ repoId: string; revision: string; workerId?: string }>;
type Scope = LanClientSelection['scope'];

export type PairedLanInput =
  /** Signed out, computer unpaired or no longer compatible. Withdraws. */
  | { state: 'gone' }
  /** A backgrounded app or unverified relay presence. A foreground app can check the saved pairing. */
  | { state: 'waiting'; accountId: string; computerId?: string;
      installation?: { deviceId: string; release: string }; online?: true; conversation?: PairedLanConversation }
  | { state: 'ready'; scope: Scope; daemonRelease: string; release: string; conversation?: PairedLanConversation;
      fromStoredPairing?: true; write?: LanOffer['write']; writeTenure?: number };

export function pairedLanInput(app: {
  accountId?: string | null; deviceId?: string | null; presence: ComputerPresence | null;
  online: boolean; foreground: boolean; release: string; conversation?: PairedLanConversation;
  writeTenure?: number;
}): PairedLanInput {
  const { accountId, deviceId, presence, release, conversation } = app;
  if (!accountId || presence?.computer === null) return { state: 'gone' };
  const computerId = presence?.computer?.id;
  const runtime = presence?.runtime;
  if (!app.online || !app.foreground || !deviceId || !computerId || !presence?.daemonConnected || !runtime)
    return { state: 'waiting', accountId, computerId,
      ...(app.foreground && deviceId && computerId ? { installation: { deviceId, release }, conversation } : {}),
      ...(app.foreground && app.online ? { online: true } : {}) };
  if (runtime.managedUpdates !== 1 || !runtime.appVersion) return { state: 'gone' };
  const write = app.writeTenure !== undefined && conversation?.workerId
    ? LanOffer.shape.write.safeParse({ worktrees: [{ repoId: conversation.repoId, workerId: conversation.workerId }] }).data
    : undefined;
  return { state: 'ready', scope: { accountId, deviceId, computerId, protocol: runtime.protocol },
    daemonRelease: runtime.appVersion, release, conversation, ...(write ? { write, writeTenure: app.writeTenure } : {}) };
}

type Ready = Extract<PairedLanInput, { state: 'ready' }>;
type Provisioning = ReturnType<typeof pairedLanClientEnrollment> & {
  restore?(): Promise<OfflineSelection | undefined>;
  retireStored?(accountId: string, handle?: string): Promise<void>;
  renew?(): Promise<void>;
};
type Bound = { key: string; revision: string; input: Ready; read: LanClientSelection['read'] };

export function pairedLanEnrollmentOwner(options: {
  enabled: boolean;
  apiUrl: string;
  accountId?: string;
  keys(): PairedLanKeys | null | undefined;
  provision(input: Omit<Parameters<typeof pairedLanClientEnrollment>[0], 'protectedClient'> &
    Pick<Parameters<typeof pairedLanClientStore>[0], 'native'> & {
      leaseClock?(): LanLeaseClock | null | undefined;
    }): Provisioning;
  onRestored?(scope?: Scope): void;
  identity(): Promise<LanControlIdentity | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const lifetime = new AbortController();
  let keys: PairedLanKeys | undefined;
  let provisioning: Provisioning | undefined;
  let bound: Bound | undefined;
  let selection: LanClientSelection | undefined;
  let pair: LanPair | undefined;
  let applied: string | undefined;
  /** A key installed by the current attempt. Retiring the applied one then is a renewal. */
  let installed: string | undefined;
  let restored: OfflineSelection | undefined;
  let restoreTarget: string | undefined;
  let waiting = true;
  let sequence = 0;
  let nativeRevision = 0;
  let writeTenure: number | undefined;
  let running: Promise<void> | undefined;
  let again = false;

  // Time based, so a reloaded JS bundle still moves forward.
  const nextRevision = () => (nativeRevision = Math.max(nativeRevision + 1, now()));
  const within = <T>(work: Promise<T>) => new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Sign-in was not available in time.')), 10_000);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

  function withdraw(renewed = false) {
    applied = undefined;
    if (renewed) appliedLanGrant.replaced();
    else appliedLanGrant.withdraw();
    keys?.withdrawEnrollment(nextRevision());
  }

  function protectedStore() {
    keys ??= options.keys() ?? undefined;
    if (keys) provisioning ??= provision(keys);
    return provisioning;
  }

  function retire() {
    const handle = applied ?? restored?.handle;
    const account = restored?.enrollment.pair.peer.accountId ?? bound?.input.scope.accountId ?? options.accountId;
    bound = selection = pair = undefined;
    restored = restoreTarget = undefined;
    writeTenure = undefined;
    provisioning?.cancel();
    const store = account ? protectedStore() : undefined;
    withdraw();
    if (account) void store?.retireStored?.(account, handle).catch(() => {});
    options.onRestored?.();
    if (handle && !store?.retireStored) void keys?.discardIdentity(handle).catch(() => {});
  }

  function provision(native: PairedLanKeys) {
    return options.provision({
      enabled: options.enabled, apiUrl: options.apiUrl, signal: lifetime.signal, fetch: options.fetch, now,
      leaseClock: () => native.leaseClock?.(),
      current: () => selection,
      native: {
        prepare: () => {
          appliedLanGrant.renewing();
          return native.prepareIdentity();
        },
        sign: (_revision, handle, message) => native.signIdentity(handle, message),
        installIdentity: async (_revision, handle, enrollment) => {
          const { accountId, deviceId, computerId, protocol } = enrollment.pair.peer;
          const ok = await native.installIdentity(handle, JSON.stringify(enrollment), accountId, deviceId, computerId,
            protocol);
          if (ok) installed = handle;
          return ok;
        },
        matchesIdentity: (handle, enrollment) => {
          const { accountId, deviceId, computerId, protocol } = enrollment.pair.peer;
          return native.matchesIdentity(handle, JSON.stringify(enrollment), accountId, deviceId, computerId, protocol);
        },
        discard: async (_revision, handle) => {
          // A refused or replaced key stops being used before it is deleted.
          if (handle === applied) withdraw(!!installed && installed !== handle);
          await native.discardIdentity(handle);
        },
      },
    });
  }

  async function restore(input: Extract<PairedLanInput, { state: 'waiting' }>, target: string) {
    const native = protectedStore();
    const saved = await native?.restore?.();
    if (!saved || !keys || !input.installation || restoreTarget !== target || lifetime.signal.aborted) return;
    const { pair, lease } = saved.enrollment;
    const scope = pair.peer;
    if (scope.accountId !== input.accountId || scope.deviceId !== input.installation.deviceId ||
        scope.computerId !== input.computerId || pair.clientRelease !== input.installation.release) {
      await native?.retireStored?.(scope.accountId, saved.handle);
      return;
    }
    const revision = nextRevision();
    const ok = await keys.applyEnrollment(revision, saved.handle, JSON.stringify(saved.enrollment),
      scope.accountId, scope.deviceId, scope.computerId, scope.protocol);
    if (!ok || restoreTarget !== target || lifetime.signal.aborted) return;
    restored = saved;
    applied = saved.handle;
    if (!saved.current()) { retire(); return; }
    appliedLanGrant.set({ id: lease.id, scope, read: lease.read, expiresAt: lease.expiresAt, current: saved.current,
      refused: () => { if (restored === saved) retire(); } });
    appliedLanGrant.viewing(input.conversation);
    options.onRestored?.(scope);
  }

  async function run() {
    const mine = bound;
    if (!mine || waiting || lifetime.signal.aborted) return;
    const native = protectedStore();
    if (!keys || !native) return;
    const identity = await within(options.identity());
    if (!identity || mine !== bound) return;
    const { scope, release } = mine.input;
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]);
    const reopened = restored;
    if (reopened) {
      // Revocation is available even when the Mac has no live compatibility record.
      const status = await pairedLanControlClient(options.apiUrl, options.fetch)(identity, '/self', 'POST', signal,
        reopened.enrollment.pair);
      if (mine !== bound) return;
      if (status.status === 401 || status.status === 403) { retire(); return; }
      if (status.status !== 204) return;
    }
    let refused = false;
    const loaded = pair ?? await loadLanClientPairing(options.apiUrl, identity, { scope, release }, signal, async (url, init) => {
      const response = await (options.fetch ?? fetch)(url, init);
      refused = response.status === 401 || response.status === 403;
      return response;
    });
    if (mine !== bound) return;
    if (refused) { retire(); return; }
    if (!loaded) return;
    if (reopened && !sameLanPair(reopened.enrollment.pair, loaded)) { retire(); return; }
    pair = loaded;
    const asked = mine.read;
    selection = { revision: mine.revision, scope, generation: pair.generation, daemonRelease: pair.daemonRelease,
      release, read: asked, conversations: true, identity, ...(mine.input.write ? { write: mine.input.write } : {}) };
    installed = undefined;
    // A failed renewal leaves the current lease in place until it expires.
    const newTenure = mine.input.writeTenure !== undefined && mine.input.writeTenure !== writeTenure;
    await ((reopened || newTenure) ? native.renew?.() ?? native.refresh() : native.refresh())?.catch(() => {});
    const active = await native.active();
    if (mine !== bound) return;
    if (!active) {
      // The computer may have been paired again, so ask for the pairing next time.
      pair = undefined;
      return;
    }
    if (reopened?.handle === active.handle && !reopened.current()) { retire(); return; }
    if (active.handle === applied) return;
    const { accountId, deviceId, computerId, protocol } = scope;
    const ok = await keys.applyEnrollment(nextRevision(), active.handle, JSON.stringify(active.enrollment),
      accountId, deviceId, computerId, protocol);
    // A change of target withdraws with a later revision, so only the bookkeeping is left.
    if (!ok || bound?.key !== mine.key) return;
    restored = undefined;
    applied = active.handle;
    const { id, read, write, expiresAt } = active.enrollment.lease;
    writeTenure = sameLanWrite(mine.input.write, active.askedWrite) ? mine.input.writeTenure : undefined;
    const leaseCurrent = write && writeTenure !== undefined ? () => pairedLanLeaseLive(active.enrollment.lease, now()) : undefined;
    leaseCurrent?.();
    appliedLanGrant.set({ id, scope, read, expiresAt,
      ...(leaseCurrent ? { write, writeTenure, current: leaseCurrent } : {}),
      ...(reopened?.handle === active.handle ? { current: reopened.current } : {}),
      ...(native.retireStored ? { refused: () => { if (applied === active.handle) retire(); } } : {}) });
    appliedLanGrant.viewing(bound.read.history);
    if (reopened) options.onRestored?.(mine.input.fromStoredPairing ? scope : undefined);
    // A computer can downgrade a renewal while the phone is already viewing another chat.
    if (!read.conversations && !sameLanRead(asked, mine.read)) again = true;
  }

  /** Call on a timer well inside the lease. Safe to call at any time. */
  function tick(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await run().catch(() => {});
      } while (again);
      appliedLanGrant.settled();
    })().finally(() => { running = undefined; });
    return running;
  }

  function update(input: PairedLanInput): Promise<void> {
    if (!options.enabled || lifetime.signal.aborted) return Promise.resolve();
    if (input.state === 'waiting' && input.online && input.installation) {
      const saved = restored?.enrollment.pair;
      if (saved && saved.peer.accountId === input.accountId && saved.peer.deviceId === input.installation.deviceId &&
          saved.peer.computerId === input.computerId && saved.clientRelease === input.installation.release) {
        // The control plane can verify the saved pairing before the Mac reports relay presence.
        input = { state: 'ready', scope: saved.peer, daemonRelease: saved.daemonRelease, release: saved.clientRelease,
          conversation: input.conversation, fromStoredPairing: true };
      }
    }
    const resumed = waiting;
    waiting = input.state !== 'ready';
    if (input.state === 'gone') {
      if (bound || restored || restoreTarget || options.accountId) retire();
      return Promise.resolve();
    }
    if (input.state === 'waiting') {
      const current = bound?.input.scope ?? restored?.enrollment.pair.peer;
      if (current && (current.accountId !== input.accountId ||
          (input.computerId && current.computerId !== input.computerId) ||
          (input.installation && current.deviceId !== input.installation.deviceId))) retire();
      if (input.online || !input.installation || !input.computerId) {
        if (restoreTarget && !restored) withdraw();
        restoreTarget = undefined;
      } else if ((!bound && !restored) || (restored && !applied)) {
        const target = JSON.stringify([input.accountId, input.installation.deviceId, input.computerId, input.installation.release]);
        if (restoreTarget !== target) {
          if (restoreTarget) withdraw();
          provisioning?.cancel();
          bound = selection = pair = undefined;
          restoreTarget = target;
          return restore(input, target).catch(() => {});
        }
      } else if (restored) appliedLanGrant.viewing(input.conversation);
      return Promise.resolve();
    }
    const { accountId, deviceId, computerId, protocol } = input.scope;
    const key = JSON.stringify([accountId, deviceId, computerId, protocol, input.daemonRelease, input.release]);
    if (restoreTarget && !restored) withdraw();
    restoreTarget = undefined;
    if (resumed) pair = undefined;
    if (restored) {
      const previous = restored.enrollment.pair;
      if (previous.peer.accountId !== accountId || previous.peer.deviceId !== deviceId ||
          previous.peer.computerId !== computerId || previous.peer.protocol !== protocol ||
          previous.clientRelease !== input.release || previous.daemonRelease !== input.daemonRelease) retire();
      else if (applied) { withdraw(); options.onRestored?.(); }
    }
    const viewed = LanOffer.shape.read.safeParse({ settings: true, history: input.conversation });
    const read: LanClientSelection['read'] = viewed.success ? viewed.data : { settings: true };
    if (bound && bound.key !== key) retire();
    appliedLanGrant.viewing(input.conversation);
    const grant = appliedLanGrant.get();
    const coversConversations = grant?.read.conversations && grant.expiresAt > now() && grant.current?.() !== false;
    if (bound && (sameLanRead(bound.read, read) || coversConversations) &&
        sameLanWrite(bound.input.write, input.write) && bound.input.writeTenure === input.writeTenure) {
      // Keep the current chat in the next offer in case the computer grants only one.
      bound.read = read;
      return resumed ? tick() : Promise.resolve();
    }
    // Another conversation: enroll again. The current lease serves until the new one is installed.
    selection = undefined;
    provisioning?.cancel();
    bound = { key, revision: String(++sequence), input, read };
    return tick();
  }

  function dispose() {
    if (options.enabled && (bound || restored || restoreTarget || options.accountId)) retire();
    lifetime.abort();
  }

  return { update, tick, dispose };
}
