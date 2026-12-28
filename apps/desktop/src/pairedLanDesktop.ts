import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { uuidv7 } from 'uuidv7';
import {
  HOST_WRITE_WORKTREES, type CodeReadRequest, type CodeReadResult, type CodeSendMessage, type CodeSendReply,
  type HostWriteWorktree, type VerifiedReadSession, type WorkspaceCommand, type WorkspaceSnapshot,
} from '@lucidity/shared';
import {
  loadLanClientPairing, type LanClientSelection, type pairedLanClientEnrollment,
} from '@lucidity/shared/paired-lan-client-enrollment';
import {
  LanOffer, LanWritePermission, sameLanRead, sameLanWrite, type LanEnrollment, type LanPair,
} from '@lucidity/shared/paired-lan-enrollment';
import {
  matchesPairedLanHistoryScope, PairedLanReadError, pairedLanReadClient, samePairedLanScope, type PairedLanReadIo,
} from '@lucidity/shared/paired-lan-reads';
import {
  PAIRED_LAN_WRITE_BYTES, pairedLanWriteBody, pairedLanWriteDenied, pairedLanWriteReply,
} from '@lucidity/shared/paired-lan-writes';
import type { CredentialEncryption } from './auth.js';
import type { HostReadRequest, HostReadResult } from './hostReadClient.js';
import type { HostWriteLimits, HostWriteRoute } from './hostWrites.js';
import { desktopPairedLanProvisioning } from './pairedLanProvisioning.js';
import type { pairedLanHelper } from './pairedLanHelper.js';
import type { ConnectionView } from './protocol.js';

const TICK_MS = 15_000;
/** A locked Mac, or one without a Secure Enclave, cannot make a key. It is not asked again at once. */
const CUSTODY_RETRY_MS = 5 * 60_000;
const READ_BUDGET_MS = 2000;
/** How long the Mac has to answer before a connected relay is asked as well. */
const HEAD_START_MS = 300;
/** A send with nowhere else to go waits this long for the Mac. */
const SEND_BUDGET_MS = 5000;
/** A lease that came without the sends asked for is asked for again, less often each time. */
const WRITE_RETRY_MS = 30_000;
const WRITE_RETRY_MAX_MS = 10 * 60_000;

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
  /** The Workers it may send to, when the Mac granted that. */
  write?: LanEnrollment['lease']['write'];
  writeTenure?: number;
  expiresAt: number;
  client: ReturnType<typeof pairedLanReadClient>;
};

/** Off unless asked for, and only macOS has the key helper. */
export function pairedLanHelperPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, resources: string) {
  return env.LUCIDITY_DESKTOP_PAIRED_LAN === '1' && platform === 'darwin' ? join(resources, 'lucidity-lan-helper') : undefined;
}

const unavailable = { status: 'unavailable' } as const;
const unsent = { state: 'unavailable', unsent: true } as const;
const unconfirmed = { state: 'unavailable' } as const;
const headStart = () => delay(HEAD_START_MS, 'slow' as const, { ref: false });

/** A send that skips the relay over Wi-Fi. Wi-Fi carries no output reading or actions. */
export type PairedLanSendRoute = Pick<HostWriteRoute, 'scope' | 'send' | 'receipt'>;

/** As many of the newest Workers as one lease may name. */
function writable(worktrees: HostWriteWorktree[]) {
  const newest = [...worktrees].sort((a, b) => b.workerId.localeCompare(a.workerId)).slice(0, HOST_WRITE_WORKTREES);
  while (newest.length && !LanWritePermission.safeParse({ worktrees: newest }).success) newest.pop();
  return newest.length ? { worktrees: newest } : undefined;
}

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
  /** Asks to send as well. Off by default, behind its own switch. */
  writes?: boolean;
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
  /** Whether the Mac answered its last check fast enough to be tried ahead of a working relay. */
  let quick = false;
  let worktrees: (() => HostWriteWorktree[]) | undefined;
  let observedTenure: number | undefined;
  /** The control tenure and Workers the current lease was asked for. */
  let askedFor: string | undefined;
  /** How many leases in a row came without sending, and when the last one did. */
  let ungranted = 0, ungrantedAt = 0;
  /** The Mac could not judge a send with this lease, as after its agent restarts. */
  let stale = false;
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

  function controlTenure(view: ConnectionView) {
    const presence = view.presence;
    if (presence?.readOnly === false && presence.controllerId && presence.controllerId === presence.deviceId)
      return presence.controlRevision;
  }

  function observeControl(view: ConnectionView) {
    if (!view.connected || !view.presence) return;
    observedTenure = controlTenure(view);
    if (lease?.writeTenure !== undefined && observedTenure !== lease.writeTenure) {
      lease.writeTenure = undefined;
      askedFor = undefined;
    }
  }

  function forget() {
    lease = session = undefined;
  }

  function retire() {
    const handle = lease?.handle;
    bound = selection = pair = askedFor = undefined;
    ungranted = 0;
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
    const started = performance.now();
    const result = await held.client.probe(held.scope, signal, { leaseId: held.id, expiresAt: held.expiresAt })
      .catch(() => undefined);
    if (lease !== held) return;
    session = result?.state === 'ready' ? result.value : undefined;
    quick = performance.now() - started < HEAD_START_MS;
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
    const latest = options.view();
    if (options.writes) observeControl(latest);
    const writeTenure = options.writes && latest.connected && latest.presence?.computer?.id === scope.computerId
      ? controlTenure(latest) : undefined;
    const write = writeTenure === undefined ? undefined : writable(worktrees?.() ?? []);
    const tenure = write && JSON.stringify([writeTenure, write.worktrees]);
    const due = ungranted > 0 && now() - ungrantedAt >= Math.min(WRITE_RETRY_MS * 2 ** (ungranted - 1), WRITE_RETRY_MAX_MS);
    const replace = !!tenure && (tenure !== askedFor || stale || due);
    const same = selection && sameLanRead(selection.read, read) && sameLanWrite(selection.write, write) &&
      selection.generation === pair.generation && selection.identity.credential === credential;
    selection = { revision: same ? selection!.revision : String(++sequence), scope, generation: pair.generation,
      daemonRelease: runtime.appVersion, release: options.release, read, conversations: true, write, identity };
    provisioning ??= provision();
    // A failed renewal leaves the current lease in place until it expires.
    await provisioning.refresh(replace)?.catch(() => {});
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
    const { id, read: granted, write: grantedWrite, expiresAt } = enrollment.lease;
    session = undefined;
    ungranted = !tenure || grantedWrite ? 0 : tenure === askedFor ? ungranted + 1 : 1;
    ungrantedAt = now();
    askedFor = writeTenure === observedTenure ? tenure : undefined;
    stale = false;
    lease = { handle, id, scope, asked: read, read: granted, write: grantedWrite,
      writeTenure: writeTenure === observedTenure ? writeTenure : undefined, expiresAt,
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

  const sendable = (target: HostWriteWorktree) => {
    const held = lease;
    if (!held || held.id === refused || stale || !current(held) || held.writeTenure === undefined) return;
    const view = options.view();
    if (view.connected && controlTenure(view) !== held.writeTenure) return;
    if (held.write?.worktrees.some(item => item.repoId === target.repoId && item.workerId === target.workerId)) return held;
  };

  const writes = {
    /** The workbench names the Workers a lease may cover. */
    bind(list: () => HostWriteWorktree[]) { worktrees = list; },
    /** Whether a send to this Worker could be tried over Wi-Fi. */
    covers: (target: HostWriteWorktree) => !!sendable(target),
    /** `limits` are given while the relay could carry the send instead. Then only a Mac that just
     * answered quickly is tried, and nothing waits to find out. */
    async route(target: HostWriteWorktree, limits?: HostWriteLimits): Promise<PairedLanSendRoute | undefined> {
      const held = sendable(target);
      if (!held) return;
      if (!limits && !session) await probe(AbortSignal.any([lifetime.signal, AbortSignal.timeout(READ_BUDGET_MS)]));
      const currentGrant = () => sendable(target) === held;
      if (!currentGrant() || !session || (limits && !quick)) return;
      const binding = { scope: held.scope, leaseId: held.id, expiresAt: held.expiresAt };
      const retire = () => {
        if (lease !== held) return;
        refused = held.id;
        session = undefined;
      };
      const ask = async (kind: 'send' | 'receipt', input: CodeSendMessage): Promise<CodeSendReply> => {
        if (!currentGrant() || !samePairedLanScope(binding.scope, input.scope) ||
            input.repoId !== target.repoId || input.workerId !== target.workerId) return unsent;
        const body = pairedLanWriteBody(kind, binding, { ...input, workerId: target.workerId });
        if (Buffer.byteLength(body) > PAIRED_LAN_WRITE_BYTES) return unsent;
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(limits?.answer ?? SEND_BUDGET_MS)]);
        try {
          const { status, body: reply } = await held.client.post(body, signal, {
            canPost: currentGrant, connectBudget: limits?.open, lookupBudget: limits?.open, localDenial: retire,
          });
          const result = pairedLanWriteReply(status, reply);
          if (status === 401 || status === 403) retire();
          if (status === 200 && result.state === 'unavailable' && lease === held) stale = true;
          return result;
        } catch (error) {
          // Wait for the next successful probe before trying a send through this lease again.
          if (lease === held) session = undefined;
          if (error instanceof PairedLanReadError && error.code === 'denied') {
            retire();
            return pairedLanWriteDenied;
          }
          return error instanceof PairedLanReadError && error.code === 'unreachable' ? unsent : unconfirmed;
        }
      };
      return { scope: held.scope, send: input => ask('send', input), receipt: input => ask('receipt', input) };
    },
  };

  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref();

  return {
    /** Present only with the switch on. */
    writes: options.writes ? writes : undefined,
    observeControl,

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
