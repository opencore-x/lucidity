import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { uuidv7 } from 'uuidv7';
import type { CodeReadRequest, CodeReadResult, VerifiedReadSession, WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import {
  loadLanClientPairing, type LanClientSelection, type pairedLanClientEnrollment,
} from '@lucidity/shared/paired-lan-client-enrollment';
import { LanOffer, sameLanRead, type LanEnrollment, type LanPair } from '@lucidity/shared/paired-lan-enrollment';
import {
  matchesPairedLanHistoryScope, PairedLanReadError, pairedLanReadClient, type PairedLanReadIo,
} from '@lucidity/shared/paired-lan-reads';
import type { CredentialEncryption } from './auth.js';
import type { HostReadRequest, HostReadResult } from './hostReadClient.js';
import { desktopPairedLanProvisioning } from './pairedLanProvisioning.js';
import type { pairedLanHelper } from './pairedLanHelper.js';
import type { ConnectionView } from './protocol.js';

const TICK_MS = 15_000;
/** A locked Mac, or one without a Secure Enclave, cannot make a key. It is not asked again at once. */
const CUSTODY_RETRY_MS = 5 * 60_000;
const READ_BUDGET_MS = 2000;
/** How long the Mac has to answer before a connected relay is asked as well. */
const HEAD_START_MS = 300;

type Helper = ReturnType<typeof pairedLanHelper>;
type Reader = { read(request: HostReadRequest, signal: AbortSignal): Promise<HostReadResult> };
type Scope = LanClientSelection['scope'];
type Read = LanClientSelection['read'];
type Grant = LanEnrollment['lease']['read'];
type Conversation = NonNullable<Read['history']>;
type Lease = {
  handle: string;
  id: string;
  scope: Scope;
  /** What was asked for. The Mac may have granted less. */
  asked: Read;
  read: Grant;
  expiresAt: number;
  client: ReturnType<typeof pairedLanReadClient>;
};

/** Off unless asked for, and only macOS has the key helper. */
export function pairedLanHelperPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, resources: string) {
  return env.LUCIDITY_DESKTOP_PAIRED_LAN === '1' && platform === 'darwin' ? join(resources, 'lucidity-lan-helper') : undefined;
}

const unavailable = { status: 'unavailable' } as const;
const headStart = () => delay(HEAD_START_MS, 'slow' as const, { ref: false });

/** One local reader: the same-Mac route where it can answer, then the paired Mac over Wi-Fi. */
export function pairedLanReadsAfter(sameHost: Reader | undefined, wifi: Reader): Reader {
  if (!sameHost) return { read: (request, signal) => wifi.read(request, signal) };
  return { async read(request, signal) {
    const local = await sameHost.read(request, signal);
    return local.status === 'unavailable' ? wifi.read(request, signal) : local;
  } };
}
const refusedByMac = 'Your computer refused this read over Wi-Fi. Try again.';

function covers(read: Grant, request: CodeReadRequest) {
  if (request.kind === 'getConfig') return !!read.settings;
  if (request.kind !== 'workspaces') return false;
  // The Mac checks each conversation as it is asked for.
  if (read.conversations) return true;
  if (!read.history) return false;
  const { command } = request;
  return read.history.repoId === command.repoId && read.history.revision === command.revision &&
    read.history.workerId === ('workerId' in command ? command.workerId : undefined);
}

/**
 * Enrolls this Desktop with its paired Mac and reads over the local network when the lease covers
 * the read. Everything else, including every failure to reach the Mac, is left to the relay.
 */
export function desktopPairedLan(options: {
  apiUrl: string;
  release: string;
  directory: string;
  encryption: CredentialEncryption;
  helper: Helper;
  view(): ConnectionView;
  credential(): string | undefined;
  installationProof(): string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const { helper } = options;
  const lifetime = new AbortController();
  /** Reads whose failure was the computer or the enrollment saying no, not the network. */
  const denials = new WeakSet<AbortSignal>();
  let provisioning: ReturnType<typeof pairedLanClientEnrollment> | undefined;
  let selection: LanClientSelection | undefined;
  let pair: LanPair | undefined;
  let bound: string | undefined;
  let lease: Lease | undefined;
  let session: VerifiedReadSession | undefined;
  let refused: string | undefined;
  let viewed: Conversation | undefined;
  let custodyFailedAt: number | undefined;
  let sequence = 0;
  let running: Promise<void> | undefined;
  let again = false;

  function subject() {
    const view = options.view();
    if (lifetime.signal.aborted || view.auth !== 'signed-in' || view.signInRequired || !view.account || !view.device ||
        view.compatibility === 'blocked' || view.compatibility === 'updating' || view.presence?.computer === null ||
        !options.credential()) return;
    return { view, accountId: view.account.id, deviceId: view.device.id, computerId: view.presence?.computer?.id };
  }

  /** The lease belongs to this account and computer. A dropped relay does not change that. */
  function current(held: Lease) {
    const active = subject();
    return !!active && active.accountId === held.scope.accountId && active.deviceId === held.scope.deviceId &&
      (active.computerId ?? held.scope.computerId) === held.scope.computerId && held.expiresAt > now();
  }

  function forget() {
    lease = session = undefined;
  }

  function retire() {
    const handle = lease?.handle;
    bound = selection = pair = undefined;
    forget();
    provisioning?.cancel();
    void helper.withdraw().catch(() => {});
    if (handle) void helper.native.discard('', handle).catch(() => {});
  }

  function transport(scope: Scope): PairedLanReadIo {
    const io = helper.transport(scope);
    const note = (signal: AbortSignal, error: unknown) => {
      if (error instanceof PairedLanReadError && error.code === 'denied') denials.add(signal);
      throw error;
    };
    return {
      resolveLocal: (hostname, signal) => io.resolveLocal(hostname, signal).catch(error => note(signal, error)),
      async post(endpoint, body, signal, budget) {
        const reply = await io.post(endpoint, body, signal, budget).catch(error => note(signal, error));
        if (reply.status === 401 || reply.status === 403) denials.add(signal);
        return reply;
      },
    };
  }

  async function probe(signal: AbortSignal) {
    const held = lease;
    if (!held || held.id === refused || !current(held)) return;
    const result = await held.client.probe(held.scope, signal, { leaseId: held.id, expiresAt: held.expiresAt })
      .catch(() => undefined);
    if (lease === held) session = result?.state === 'ready' ? result.value : undefined;
  }

  function provision() {
    return desktopPairedLanProvisioning({
      directory: options.directory, encryption: options.encryption, enabled: true, apiUrl: options.apiUrl,
      signal: lifetime.signal, fetch: options.fetch, now, current: () => selection,
      native: {
        ...helper.native,
        prepare: async () => {
          try {
            const key = await helper.native.prepare();
            custodyFailedAt = undefined;
            return key;
          } catch (error) {
            custodyFailedAt = now();
            throw error;
          }
        },
        discard: async (revision, handle) => {
          // A refused or replaced key stops being used before it is deleted.
          if (lease?.handle === handle) forget();
          await helper.native.discard(revision, handle);
        },
      },
    });
  }

  async function enroll() {
    const active = subject();
    if (!active) {
      if (bound) retire();
      return;
    }
    const { view } = active;
    const runtime = view.presence?.runtime;
    // A dropped relay keeps the lease. Only a connected, managed computer can issue another.
    if (!view.connected || !view.presence?.daemonConnected || !runtime || !active.computerId) return;
    // The same-Mac route covers this computer, and a Mac does not reach itself over Wi-Fi.
    if (runtime.managedUpdates !== 1 || !runtime.appVersion || active.computerId === view.localComputerId) {
      if (bound) retire();
      return;
    }
    const scope = { accountId: active.accountId, deviceId: active.deviceId, computerId: active.computerId, protocol: runtime.protocol };
    const key = JSON.stringify([scope, runtime.appVersion]);
    if (bound && bound !== key) retire();
    bound = key;
    if (!lease && custodyFailedAt !== undefined && now() - custodyFailedAt < CUSTODY_RETRY_MS) return;
    const credential = options.credential(), installationProof = options.installationProof();
    if (!credential || !installationProof) return;
    const identity = { credential, installationProof };
    pair ??= await loadLanClientPairing(options.apiUrl, identity, { scope, release: options.release },
      AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]), options.fetch);
    if (!pair || bound !== key) return;
    const asked = LanOffer.shape.read.safeParse({ settings: true, history: viewed });
    // A lease for every conversation already covers the one now on screen, so it is not replaced for it.
    // One the Mac has refused is, which the next conversation then does.
    const read: Read = lease?.read.conversations && lease.id !== refused ? lease.asked
      : asked.success ? asked.data : { settings: true };
    const same = selection && sameLanRead(selection.read, read) && selection.generation === pair.generation &&
      selection.identity.credential === credential;
    selection = { revision: same ? selection!.revision : String(++sequence), scope, generation: pair.generation,
      daemonRelease: runtime.appVersion, release: options.release, read, conversations: true, identity };
    provisioning ??= provision();
    // A failed renewal leaves the current lease in place until it expires.
    await provisioning.refresh()?.catch(() => {});
    const installed = await provisioning.active();
    if (bound !== key) return;
    if (!installed) {
      // The computer may have been paired again, so ask for the pairing next time.
      pair = undefined;
      // The same request no longer has a usable key or lease, so stop reading with the old one.
      if (lease && sameLanRead(lease.asked, read)) forget();
      return;
    }
    if (installed.handle === lease?.handle) return;
    const { enrollment, handle } = installed;
    if (!await helper.apply(handle, enrollment) || bound !== key) return;
    const { id, read: granted, expiresAt } = enrollment.lease;
    session = undefined;
    lease = { handle, id, scope, asked: read, read: granted, expiresAt,
      client: pairedLanReadClient(enrollment.endpoint, transport(scope)) };
  }

  function tick(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await enroll().catch(() => {});
        await probe(AbortSignal.any([lifetime.signal, AbortSignal.timeout(READ_BUDGET_MS)]));
      } while (again && !lifetime.signal.aborted);
    })().finally(() => { running = undefined; });
    return running;
  }

  /** Ask the Mac. Nothing means the read is the relay's to serve. */
  async function fromMac(request: CodeReadRequest, caller: AbortSignal, renewed = false): Promise<CodeReadResult | undefined> {
    const held = lease, live = session;
    if (!held || !live || !current(held) || !covers(held.read, request)) return;
    const signal = AbortSignal.any([caller, lifetime.signal, AbortSignal.timeout(READ_BUDGET_MS)]);
    let result: CodeReadResult;
    try {
      result = await live.read(request, signal);
    } catch {
      caller.throwIfAborted();
      if (session === live) session = undefined;
      return;
    }
    if (result.state === 'ready') return current(held) ? result : undefined;
    if (result.state === 'unavailable' || !denials.has(signal)) {
      if (session === live) session = undefined;
      return;
    }
    // The Mac replaces the old grant before this Desktop has the new one.
    await running;
    if (lease !== held) {
      if (renewed) return;
      await probe(signal);
      return fromMac(request, caller, true);
    }
    refused = held.id;
    session = undefined;
    return current(held) ? result : undefined;
  }

  function viewing(conversation: Conversation) {
    if (viewed && viewed.repoId === conversation.repoId && viewed.revision === conversation.revision &&
        viewed.workerId === conversation.workerId) return;
    viewed = conversation;
    void tick();
  }

  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref();

  return {
    /** The newest page of a conversation: from the Mac when covered, otherwise from `relay`. */
    async history(command: WorkspaceCommand, revision: string | undefined, active: boolean,
      relay: () => Promise<WorkspaceSnapshot>, signal: AbortSignal): Promise<WorkspaceSnapshot> {
      const { repoId, workerId } = command;
      if (command.action !== 'history' || !repoId) return relay();
      const known = workerId ? '0' : revision;
      const newest = async () => {
        // Opening Main records it on the computer, and only the relay can do that.
        if (!known || command.before || (command.open && !workerId)) return relay();
        const local = fromMac({ id: uuidv7(), kind: 'workspaces', command: { action: 'history', repoId, revision: known,
          ...(workerId ? { workerId } : { checkout: true }) } }, signal).then(result => {
          if (result?.state === 'denied') throw new Error(refusedByMac);
          return result?.state === 'ready' && result.value.kind === 'workspaces' ? result.value.snapshot : undefined;
        });
        const soon = await Promise.race([local, headStart()]);
        if (soon !== 'slow') return soon ?? relay();
        const relayed = relay();
        // A slow Mac never holds up the chat: whichever answers first is shown.
        return Promise.any([relayed, local.then(value => value ?? Promise.reject(new Error(refusedByMac)))])
          .catch(() => relayed);
      };
      const saved = await newest();
      const seen = workerId ? '0' : saved.checkout?.revision;
      if (active && seen) viewing({ repoId, revision: seen, ...(workerId ? { workerId } : {}) });
      return saved;
    },

    /** The same-Mac reader's shape, for Settings and for reads while the relay is away. */
    async read(request: HostReadRequest, signal: AbortSignal): Promise<HostReadResult> {
      const held = lease;
      if (request.kind === 'discoverWorkspaces' || !held || !current(held) || !covers(held.read, request)) return unavailable;
      // While the relay serves, an unverified Mac is not worth waiting for.
      if (!session && !options.view().connected) await probe(AbortSignal.any([signal, AbortSignal.timeout(READ_BUDGET_MS)]));
      const answered = fromMac(request, signal).catch(() => undefined);
      const soon = options.view().connected ? await Promise.race([answered, headStart()]) : await answered;
      const result = soon === 'slow' ? undefined : soon;
      if (result?.state === 'denied') return { status: 'denied' };
      if (result?.state !== 'ready' || (request.kind === 'workspaces' && (result.value.kind !== 'workspaces' ||
          !matchesPairedLanHistoryScope(request.command, result.value.snapshot)))) return unavailable;
      // The paired client parsed the reply for this kind of request.
      const response = result.value as Extract<HostReadResult, { status: 'ready' }>['response'];
      return { status: 'ready', computerId: held.scope.computerId, response };
    },

    tick,
    /** Sign-out. No later read can use the selection. */
    withdraw: retire,
    close() {
      if (lifetime.signal.aborted) return;
      clearInterval(timer);
      lifetime.abort();
      forget();
      provisioning?.cancel();
      // The keys exist only inside the helper, so ending it destroys them.
      helper.close();
    },
  };
}
export type DesktopPairedLan = ReturnType<typeof desktopPairedLan>;
