import type { ComputerPresence } from '@lucidity/shared';
import {
  loadLanClientPairing, type LanClientSelection, type pairedLanClientEnrollment,
} from '@lucidity/shared/paired-lan-client-enrollment';
import type { pairedLanClientStore } from '@lucidity/shared/paired-lan-client-store';
import type { LanControlIdentity } from '@lucidity/shared/paired-lan-control-client';
import { LanOffer, sameLanRead, type LanPair } from '@lucidity/shared/paired-lan-enrollment';
import { appliedLanGrant } from './pairedLanGrant';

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
};

export type PairedLanConversation = Readonly<{ repoId: string; revision: string; workerId?: string }>;
type Scope = LanClientSelection['scope'];

export type PairedLanInput =
  /** Signed out, computer unpaired or no longer compatible. Withdraws. */
  | { state: 'gone' }
  /** A dropped connection or a backgrounded app. Nothing is requested and nothing is withdrawn. */
  | { state: 'waiting'; accountId: string; computerId?: string }
  | { state: 'ready'; scope: Scope; daemonRelease: string; release: string; conversation?: PairedLanConversation };

export function pairedLanInput(app: {
  accountId?: string | null; deviceId?: string | null; presence: ComputerPresence | null;
  online: boolean; foreground: boolean; release: string; conversation?: PairedLanConversation;
}): PairedLanInput {
  const { accountId, deviceId, presence, release, conversation } = app;
  if (!accountId || presence?.computer === null) return { state: 'gone' };
  const computerId = presence?.computer?.id;
  const runtime = presence?.runtime;
  if (!app.online || !app.foreground || !deviceId || !computerId || !presence?.daemonConnected || !runtime)
    return { state: 'waiting', accountId, computerId };
  if (runtime.managedUpdates !== 1 || !runtime.appVersion) return { state: 'gone' };
  return { state: 'ready', scope: { accountId, deviceId, computerId, protocol: runtime.protocol },
    daemonRelease: runtime.appVersion, release, conversation };
}

type Ready = Extract<PairedLanInput, { state: 'ready' }>;
type Provisioning = ReturnType<typeof pairedLanClientEnrollment>;
type Bound = { key: string; revision: string; input: Ready; read: LanClientSelection['read'] };

export function pairedLanEnrollmentOwner(options: {
  enabled: boolean;
  apiUrl: string;
  keys(): PairedLanKeys | null | undefined;
  provision(input: Omit<Parameters<typeof pairedLanClientEnrollment>[0], 'protectedClient'> &
    Pick<Parameters<typeof pairedLanClientStore>[0], 'native'>): Provisioning;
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
  let waiting = true;
  let sequence = 0;
  let nativeRevision = 0;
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

  function retire() {
    const handle = applied;
    bound = selection = pair = undefined;
    provisioning?.cancel();
    withdraw();
    if (handle) void keys?.discardIdentity(handle).catch(() => {});
  }

  function provision(native: PairedLanKeys) {
    return options.provision({
      enabled: options.enabled, apiUrl: options.apiUrl, signal: lifetime.signal, fetch: options.fetch, now,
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

  async function run() {
    const mine = bound;
    if (!mine || waiting || lifetime.signal.aborted) return;
    keys ??= options.keys() ?? undefined;
    if (!keys) return;
    const identity = await within(options.identity());
    if (!identity || mine !== bound) return;
    const { scope, release } = mine.input;
    const loaded = pair ?? await loadLanClientPairing(options.apiUrl, identity, { scope, release },
      AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]), options.fetch);
    if (!loaded || mine !== bound) return;
    pair = loaded;
    selection = { revision: mine.revision, scope, generation: pair.generation, daemonRelease: pair.daemonRelease,
      release, read: mine.read, identity };
    provisioning ??= provision(keys);
    installed = undefined;
    // A failed renewal leaves the current lease in place until it expires.
    await provisioning.refresh()?.catch(() => {});
    const active = await provisioning.active();
    if (mine !== bound) return;
    if (!active) {
      // The computer may have been paired again, so ask for the pairing next time.
      pair = undefined;
      return;
    }
    if (active.handle === applied) return;
    const { accountId, deviceId, computerId, protocol } = scope;
    const ok = await keys.applyEnrollment(nextRevision(), active.handle, JSON.stringify(active.enrollment),
      accountId, deviceId, computerId, protocol);
    // A change of target withdraws with a later revision, so only the bookkeeping is left.
    if (!ok || bound?.key !== mine.key) return;
    applied = active.handle;
    const { id, read, expiresAt } = active.enrollment.lease;
    appliedLanGrant.set({ id, scope, read, expiresAt });
    appliedLanGrant.viewing(bound.read.history);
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
    const resumed = waiting;
    waiting = input.state !== 'ready';
    if (input.state === 'gone') {
      if (bound) retire();
      return Promise.resolve();
    }
    if (input.state === 'waiting') {
      const current = bound?.input.scope;
      if (current && (current.accountId !== input.accountId ||
          (input.computerId && current.computerId !== input.computerId))) retire();
      return Promise.resolve();
    }
    const { accountId, deviceId, computerId, protocol } = input.scope;
    const key = JSON.stringify([accountId, deviceId, computerId, protocol, input.daemonRelease, input.release]);
    const viewed = LanOffer.shape.read.safeParse({ settings: true, history: input.conversation });
    const read: LanClientSelection['read'] = viewed.success ? viewed.data : { settings: true };
    if (bound && bound.key !== key) retire();
    appliedLanGrant.viewing(input.conversation);
    // Presence repeats often. Only a return from waiting is worth a request ahead of the timer.
    if (bound && sameLanRead(bound.read, read)) return resumed ? tick() : Promise.resolve();
    // Another conversation: enroll again. The current lease serves until the new one is installed.
    selection = undefined;
    provisioning?.cancel();
    bound = { key, revision: String(++sequence), input, read };
    return tick();
  }

  function dispose() {
    if (bound) retire();
    lifetime.abort();
  }

  return { update, tick, dispose };
}
