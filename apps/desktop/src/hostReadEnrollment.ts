import { randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER, DeviceInstallationProofSchema,
  HOST_READ_CONTROL_PATH, HostReadOfferSchema, isHostedApiUrl, SAME_HOST_OFFLINE_READ_MS,
} from '@lucidity/shared';
import { discoverHostReadSocket } from '@lucidity/shared/host-read-discovery';
import { hostReadPrincipal, type HostReadCredentialFile } from './hostReadCredential.js';
import { verifyOfferedHostRead, type HostReadCredential } from './hostReadClient.js';
import type { ConnectionView } from './protocol.js';

const offerTimeoutMs = 15_000;
const verificationTimeoutMs = 30_000;
// The daemon polls every 15s with a 3s fetch budget. Allow another 2s for
// scheduling and persistence when the offer lands just after a poll.
const firstVerificationDelayMs = 20_000;
// The daemon retires the previous bearer when it installs a new grant, so a
// renewal checks for that install at this pace rather than waiting the full
// delay. A changed grant file only prompts verification; it proves nothing.
const installCheckMs = 250;
// Renew while the current grant still has time for a full offer (15s) and
// verification window (30s from acceptance), plus margin for a late poll.
export const HOST_READ_RENEW_LEAD_MS = 75_000;
// While online, renew this long after the daemon accepted an offer, so the offline period
// starts from about when the connection was lost.
export const HOST_READ_RENEW_MS = 225_000;
// An offer that failed for a transient reason is retried, doubling from this pace up to the
// renewal interval. Nothing here extends a grant: a retry is a new offer.
const firstRetryMs = 15_000;
// Tokens the relay may have accepted that Desktop has not yet seen the daemon use.
const unclaimedLimit = 8;
type Outcome = 'denied' | 'rejected' | { renewAt: number; retry?: true } | undefined;

export type HostRosterLink = { id: string; proof: string };
export type HostReadRegistration = {
  credential: string;
  deviceId: string;
  installationProof: string;
  link: HostRosterLink;
};

function readyPeer(view: ConnectionView): HostReadCredential['peer'] | undefined {
  const { presence, device, account } = view;
  if (view.auth !== 'signed-in' || view.signInRequired || !view.connected || view.workReady !== true ||
      !presence?.daemonConnected || presence.runtime?.managedUpdates !== 1 || !presence.runtime.appVersion ||
      !presence.computer || presence.computer.id !== view.localComputerId || !device || !account) return;
  return { accountId: account.id, deviceId: device.id, computerId: presence.computer.id, protocol: presence.runtime.protocol };
}

function matches(a: HostReadCredential['peer'], b: HostReadCredential['peer']) {
  return a.accountId === b.accountId && a.deviceId === b.deviceId && a.computerId === b.computerId && a.protocol === b.protocol;
}

/** One offer per registered installation and a separate, private proof of persistence from the daemon. */
export class DesktopHostReadEnrollment {
  private lifecycle = new AbortController();
  private identity?: string;
  private pair?: { computer: string; pairedAt?: string; protocol?: number; version?: string };
  private localComputer?: string;
  private restricted = false;
  private pending?: Promise<void>;
  private attempted?: HostReadRegistration;
  private registration?: HostReadRegistration;
  private renewal?: ReturnType<typeof setTimeout>;
  private denied = false;
  private closed = false;
  private failures = 0;
  private unclaimed: { token: string; peer: HostReadCredential['peer']; registration: HostReadRegistration }[] = [];
  private adopting?: Promise<boolean>;

  constructor(private readonly options: {
    apiUrl: string;
    release: string;
    directory: string;
    store: Pick<HostReadCredentialFile, 'load' | 'save' | 'clear'>;
    current(): { view: ConnectionView; credential?: string };
    localLink(): Promise<HostRosterLink | undefined>;
    fetch?: typeof fetch;
    wait?: (milliseconds: number, signal: AbortSignal) => Promise<unknown>;
    now?: () => number;
  }) {}

  get signal() { return this.lifecycle.signal; }

  update(registration?: HostReadRegistration) {
    if (this.closed) return;
    const { view, credential } = this.options.current();
    const identity = view.auth === 'signed-in' && credential && view.account && view.device
      ? JSON.stringify([hostReadPrincipal(credential), view.account.id, view.device.id]) : undefined;
    const computer = view.presence?.computer;
    const runtime = view.presence?.runtime;
    const pair = computer && { computer: computer.id, pairedAt: computer.pairedAt,
      protocol: runtime?.protocol, version: runtime?.appVersion };
    const changedPair = this.pair && pair && (this.pair.computer !== pair.computer || this.pair.pairedAt !== pair.pairedAt ||
      (this.pair.protocol !== undefined && pair.protocol !== undefined && this.pair.protocol !== pair.protocol) ||
      (this.pair.version !== undefined && pair.version !== undefined && this.pair.version !== pair.version));
    const restricted = !!view.signInRequired || view.compatibility === 'blocked' || view.compatibility === 'updating';
    if ((this.identity && this.identity !== identity) || changedPair ||
        (this.localComputer && view.localComputerId && this.localComputer !== view.localComputerId) ||
        (restricted && !this.restricted)) this.invalidate();
    this.identity = identity;
    this.restricted = restricted;
    if (pair) this.pair = { ...pair, protocol: pair.protocol ?? this.pair?.protocol, version: pair.version ?? this.pair?.version };
    if (view.localComputerId) this.localComputer = view.localComputerId;
    this.registration = registration;
    // The daemon may have claimed an offer after its verification window, possibly while now offline.
    if (identity && !restricted && !this.pending && this.unclaimed.length) void this.adopt();

    if (!identity || restricted || this.denied || !registration || this.attempted === registration || this.pending ||
        credential !== registration.credential || !isHostedApiUrl(this.options.apiUrl)) return;
    const peer = readyPeer(view);
    if (!peer || peer.deviceId !== registration.deviceId || peer.computerId !== registration.link.id) return;
    this.attempted = registration;
    const lifecycle = this.signal;
    const current = () => {
      const active = this.options.current();
      const selected = readyPeer(active.view);
      return !lifecycle.aborted && active.credential === credential && !!selected && matches(peer, selected);
    };
    const task = this.offer(registration, peer, current, lifecycle).then(async outcome => {
      if (lifecycle.aborted) return;
      if (typeof outcome === 'object') {
        if (!outcome.retry) this.failures = 0;
        return this.renewAt(outcome.renewAt, registration, lifecycle);
      }
      if (!outcome) return;
      this.denied = true;
      this.unclaimed = [];
      // The hosted service refused this Desktop. Keep no earlier grant from it.
      if (outcome === 'rejected') await this.options.store.clear();
    }).catch(() => { /* Storage or transport failure leaves enrollment unverified. */ }).finally(() => {
      if (this.pending === task) this.pending = undefined;
    });
    this.pending = task;
    return task;
  }

  /** Offer again before the grant expires, through the same online checks as the first offer. */
  private renewAt(at: number, registration: HostReadRegistration, lifecycle: AbortSignal) {
    clearTimeout(this.renewal);
    const timer = setTimeout(() => {
      if (this.renewal === timer) this.renewal = undefined;
      if (lifecycle.aborted || this.closed) return;
      if (this.attempted === registration) this.attempted = undefined;
      void this.adopt().then(async () => {
        if (lifecycle.aborted) return;
        await this.update(this.registration);
        // Offline, nothing can be offered. Keep checking for a claim the daemon makes meanwhile.
        if (!lifecycle.aborted && !this.pending && !this.renewal && this.unclaimed.length) {
          this.renewAt((this.options.now ?? Date.now)() + firstRetryMs, registration, lifecycle);
        }
      });
    }, Math.max(0, at - (this.options.now ?? Date.now)()));
    timer.unref?.();
    this.renewal = timer;
  }

  invalidate() {
    clearTimeout(this.renewal);
    this.renewal = undefined;
    this.lifecycle.abort();
    this.lifecycle = new AbortController();
    this.identity = undefined;
    this.pair = undefined;
    this.localComputer = undefined;
    this.attempted = undefined;
    this.pending = undefined;
    this.denied = false;
    this.failures = 0;
    this.unclaimed = [];
    return this.options.store.clear().catch(() => { /* The store rejects reads after a failed write. */ });
  }

  close() {
    this.closed = true;
    clearTimeout(this.renewal);
    this.renewal = undefined;
    this.lifecycle.abort();
  }

  /** The daemon holds one grant at a time, so an older offer can no longer become it. */
  private forgetThrough(token: string) {
    this.unclaimed = this.unclaimed.slice(this.unclaimed.findIndex(offered => offered.token === token) + 1);
  }

  /** Save a token the daemon turns out to hold. It was offered under this sign-in and lifecycle, and
   * the daemon alone says how long it lasts. Works without the hosted service. */
  private adopt(): Promise<boolean> {
    if (this.adopting) return this.adopting;
    const lifecycle = this.signal;
    const opts = this.options;
    const now = opts.now ?? Date.now;
    const run = async () => {
      for (const offered of [...this.unclaimed].reverse()) {
        const { token, peer, registration } = offered;
        const signal = AbortSignal.any([lifecycle, AbortSignal.timeout(3000)]);
        const current = () => !signal.aborted && !this.closed && opts.current().credential === registration.credential;
        const socket = await discoverHostReadSocket(opts.directory);
        if (!socket || !current()) return false;
        const result = await verifyOfferedHostRead(socket, token, peer.computerId, signal);
        if (result.status !== 'ready' || !current()) continue;
        const { response } = result;
        if (!matches(response.peer, peer) || response.expiresAt <= now() ||
            response.expiresAt > now() + SAME_HOST_OFFLINE_READ_MS) continue;
        const link = await opts.localLink();
        if (link?.id !== peer.computerId || link.proof !== registration.link.proof || !current()) return false;
        await opts.store.save({ release: opts.release, principal: hostReadPrincipal(registration.credential),
          credential: { ...response, token } }, () => current() && response.expiresAt > now());
        this.forgetThrough(token);
        return true;
      }
      return false;
    };
    const task = run().catch(() => false).finally(() => { if (this.adopting === task) this.adopting = undefined; });
    this.adopting = task;
    return task;
  }

  /** Identifies the daemon's grant file without reading it. Any rename or removal changes it. */
  private async grantStamp() {
    try {
      const info = await lstat(join(this.options.directory, 'grant.json'), { bigint: true });
      return `${info.dev}:${info.ino}:${info.ctimeNs}:${info.size}`;
    } catch { return 'absent'; }
  }

  private async offer(registration: HostReadRegistration, peer: HostReadCredential['peer'], current: () => boolean,
    lifecycle: AbortSignal): Promise<Outcome> {
    const opts = this.options;
    const now = opts.now ?? Date.now;
    let signal = AbortSignal.any([lifecycle, AbortSignal.timeout(offerTimeoutMs)]);
    const usable = () => !signal.aborted && current();
    const linkCurrent = async () => {
      const link = await opts.localLink();
      return usable() && link?.id === peer.computerId && link.proof === registration.link.proof;
    };
    const saved = await opts.store.load();
    if (!usable()) return;
    const held = saved?.release === opts.release && saved.principal === hostReadPrincipal(registration.credential) &&
      matches(saved.credential.peer, peer) ? saved.credential.expiresAt : undefined;
    const heldRenewal = held === undefined ? 0
      : Math.min(held - SAME_HOST_OFFLINE_READ_MS + HOST_READ_RENEW_MS, held - HOST_READ_RENEW_LEAD_MS);
    if (heldRenewal > now()) return { renewAt: heldRenewal };
    // A drop is never final. The next registration or reconnect also offers again.
    const retry = (): Outcome => ({ retry: true,
      renewAt: now() + Math.min(HOST_READ_RENEW_MS, firstRetryMs * 2 ** Math.min(this.failures++, 4)) });
    if (!DeviceInstallationProofSchema.safeParse(registration.installationProof).success ||
        !DeviceInstallationProofSchema.safeParse(registration.link.proof).success || !await linkCurrent()) return retry();
    const endpoint = await discoverHostReadSocket(opts.directory);
    if (!endpoint || !usable()) return retry();

    const token = randomBytes(32).toString('hex');
    const before = await this.grantStamp();
    if (!usable()) return retry();
    const offer = HostReadOfferSchema.parse({ release: opts.release, tokenDigest: hostReadPrincipal(token) });
    this.unclaimed = [...this.unclaimed, { token, peer, registration }].slice(-unclaimedLimit);
    const forget = () => { this.unclaimed = this.unclaimed.filter(offered => offered.token !== token); };
    let response: Response;
    try {
      response = await (opts.fetch ?? fetch)(new URL(HOST_READ_CONTROL_PATH, opts.apiUrl), {
        method: 'POST', redirect: 'error', signal, body: JSON.stringify(offer), headers: {
          Authorization: `Bearer ${registration.credential}`, 'Content-Type': 'application/json',
          [DEVICE_INSTALLATION_PROOF_HEADER]: registration.installationProof,
          [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: registration.link.proof,
        },
      });
    } catch { return retry(); }
    if (!usable()) return retry();
    if (response.status !== 202) {
      if (response.status < 500 && response.status !== 429) return 'rejected';
      forget();
      return retry();
    }

    // Start the verification budget at acceptance so a slow POST cannot use
    // the daemon's poll window. An unknown bearer and a denial both return 403.
    signal = AbortSignal.any([lifecycle, AbortSignal.timeout(verificationTimeoutMs)]);
    const wait = opts.wait ?? ((ms, signal) => delay(ms, undefined, { signal, ref: false }));
    const verify = async (): Promise<Outcome | 'pending'> => {
      const socket = await discoverHostReadSocket(opts.directory);
      if (!usable()) return retry();
      if (!socket) return 'pending';
      const result = await verifyOfferedHostRead(socket, token, peer.computerId, signal);
      if (!usable()) return retry();
      if (result.status === 'unavailable') return 'pending';
      // A 403 may only mean the daemon has not claimed this offer yet, for example while it cannot
      // reach the service. Any other refusal or malformed reply ends the offer.
      if (result.status === 'forbidden') return 'pending';
      if (result.status === 'denied') return 'denied';
      const verified = result.response;
      const currentExpiry = () => verified.expiresAt > now() && verified.expiresAt <= now() + SAME_HOST_OFFLINE_READ_MS;
      if (!matches(verified.peer, peer) || !currentExpiry()) return 'denied';
      if (!await linkCurrent() || await discoverHostReadSocket(opts.directory) !== socket) return retry();
      await opts.store.save({ release: opts.release, principal: hostReadPrincipal(registration.credential),
        credential: { ...verified, token } }, () => usable() && currentExpiry());
      this.forgetThrough(token);
      // The daemon bounds each grant. Renewal is a new offer, never a local extension.
      // An older daemon grants minutes rather than hours, so its expiry still bounds the wait.
      return { renewAt: Math.min(now() + HOST_READ_RENEW_MS, verified.expiresAt - HOST_READ_RENEW_LEAD_MS) };
    };
    // At most one early check, made once the daemon has replaced its grant file.
    // The verdict still comes from the original schedule below.
    let waited = 0;
    while (waited < firstVerificationDelayMs) {
      if (await this.grantStamp() !== before) {
        // The daemon activates a grant just after renaming it into place.
        await wait(installCheckMs, signal);
        waited += installCheckMs;
        if (!usable()) return retry();
        const early = await verify();
        if (early !== 'pending') return early;
        break;
      }
      if (!usable()) return retry();
      const step = Math.min(installCheckMs, firstVerificationDelayMs - waited);
      await wait(step, signal);
      waited += step;
      if (!usable()) return retry();
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const pause = attempt === 0 ? firstVerificationDelayMs - waited : 2_000;
      if (pause > 0) await wait(pause, signal);
      if (!usable()) return retry();
      const outcome = await verify();
      if (outcome !== 'pending') return outcome;
    }
    return retry();
  }
}
