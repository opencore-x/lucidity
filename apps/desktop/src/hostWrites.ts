import { randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { request } from 'node:http';
import { uptime } from 'node:os';
import { join } from 'node:path';
import {
  DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER, HOST_WRITE_CONTROL_PATH, HOST_WRITE_RENEW_MS,
  HOST_READ_CONTROL_MS, HOST_WRITE_WORKTREES, HostWriteActionReplySchema, HostWriteOfferSchema, HostWriteOutputReplySchema, HostWriteReplySchema,
  HostWriteWorktreeSchema, isHostedApiUrl, SAME_HOST_MAIN_FEATURE, SAME_HOST_OFFLINE_WRITE_MS,
  type CodeReadScope, type CodeSendMessage, type CodeSendReply, type HostWriteTarget, type HostWriteWorktree, type HostWriteOutput,
} from '@lucidity/shared';
import { discoverHostReadSocket } from '@lucidity/shared/host-read-discovery';
import { z } from 'zod';
import type { CredentialEncryption } from './auth.js';
import { EncryptedFile, hostReadPrincipal as sha256Hex } from './hostReadCredential.js';
import type { HostReadRegistration } from './hostReadEnrollment.js';
import type { ConnectionView } from './protocol.js';

const retryMs = 15_000;
const tickMs = 5_000;
// The daemon holds one grant. The newest offer may not be claimed yet, so keep the ones before it.
const offerLimit = 3;
const scopeSchema = z.object({ peer: z.strictObject({ accountId: z.string(), computerId: z.string(), deviceId: z.string(),
  protocol: z.number().int().positive() }), expiresAt: z.number() });

const unreadable = { state: 'review', reason: 'Your computer could not safely confirm this saved message. Review the conversation.' } as const;
const unconfirmed = { state: 'unavailable' } as const;

export type HostWriteRoute = {
  scope: CodeReadScope;
  send(input: CodeSendMessage): Promise<CodeSendReply>;
  receipt(input: CodeSendMessage): Promise<CodeSendReply>;
  /** What the named turns of this conversation have saved since each cursor, or nothing when unreachable. */
  output(turns: HostWriteOutput['turns']): Promise<HostWriteFrame[] | undefined>;
  /** Stop, steer, a queue action or an approval. `unjudged` means nothing happened. */
  act(request: { id: string }): Promise<HostWriteAnswer>;
};
export type HostWriteAnswer = z.infer<typeof HostWriteActionReplySchema> | 'unjudged' | 'uncertain';
export type HostWriteFrame = Record<string, unknown> & { requestId: string; seq: number };

/** How long one direct attempt may take to find the agent, and then to be answered. */
export type HostWriteLimits = { open: number; answer: number };
const patient: HostWriteLimits = { open: 3000, answer: 3000 };
const closeSaveMs = 3000;
/** Room for one oversized frame, which the agent sends alone. */
const outputLimit = 32 * 1024 * 1024;

/** `age` is how old the offer was at `since`, a machine uptime, so a clock moved back cannot make
 * it younger. `confirmed` means the agent has accepted it since it was offered or read back.
 * `checkouts` are the repositories whose Main it covers. */
type Covered = { worktrees: HostWriteWorktree[]; checkouts?: string[] };
type Offer = Covered & { token: string; at: number; age: number; since: number; confirmed: boolean };
const covers = (offer: Covered, { repoId, workerId }: HostWriteTarget) => workerId
  ? offer.worktrees.some(item => item.repoId === repoId && item.workerId === workerId) : !!offer.checkouts?.includes(repoId);
type Pair = { computer: string; pairedAt?: string; protocol?: number; version?: string };
/** How far behind its last save the clock may be before saved offers are dropped. */
const clockSlackMs = 60_000;
const secret = z.string().regex(/^[a-f0-9]{64}$/);
const keptSchema = z.strictObject({
  identity: z.string().max(1000), release: z.string().max(256), apiUrl: z.string().max(512),
  link: z.strictObject({ id: z.string().max(300), proof: secret }),
  pair: z.strictObject({ computer: z.string().max(300), pairedAt: z.string().max(100).optional(),
    protocol: z.number().int().optional(), version: z.string().max(256).optional() }),
  features: z.array(z.string().max(100)).max(500),
  seen: z.number(), uptime: z.number(),
  offers: z.array(z.strictObject({ token: secret, at: z.number(), age: z.number(),
    worktrees: z.array(HostWriteWorktreeSchema).max(HOST_WRITE_WORKTREES),
    checkouts: z.array(z.string().max(300)).max(HOST_WRITE_WORKTREES).optional() })).max(offerLimit),
});
type Kept = z.infer<typeof keptSchema>;

/** The offers of one sign-in, encrypted the way the sign-in itself is. */
export class KeptHostWrites extends EncryptedFile<Kept> {
  constructor(directory: string, encryption: CredentialEncryption) {
    super(join(directory, 'host-write.enc'), keptSchema, encryption, 262_144);
  }
}

const repaired = (before: Pair, now: Pair) => before.computer !== now.computer || before.pairedAt !== now.pairedAt ||
  (before.protocol !== undefined && now.protocol !== undefined && before.protocol !== now.protocol) ||
  (before.version !== undefined && now.version !== undefined && before.version !== now.version);

const within = <T>(task: Promise<T>, signal: AbortSignal) => new Promise<T | undefined>(resolve => {
  const stop = () => resolve(undefined);
  if (signal.aborted) return stop();
  signal.addEventListener('abort', stop, { once: true });
  void task.then(resolve, stop).finally(() => signal.removeEventListener('abort', stop));
});

function post(socketPath: string, token: string, path: string, body?: unknown,
  signal = AbortSignal.timeout(patient.answer), maxBytes = 16_384): Promise<{ status: number; body?: unknown } | undefined> {
  return new Promise(resolve => {
    const json = body === undefined ? '' : JSON.stringify(body);
    // Closing after the reply is left to this side. A server that closes first can fail a large
    // request with EPIPE before its reply is read.
    const req = request({ socketPath, path, method: 'POST', agent: false, signal,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(json),
        connection: 'keep-alive' },
    }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('error', () => resolve(undefined));
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { resolve(undefined); res.destroy(); }
        else chunks.push(chunk);
      });
      res.on('end', () => {
        req.destroy();
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) as unknown : undefined });
        } catch { resolve(undefined); }
      });
    });
    req.on('error', () => resolve(undefined));
    req.end(json);
  });
}

/** Desktop main only. Holds the bearers of this sign-in's same-Mac write grant in memory, so
 * quitting Desktop ends them unless it was given somewhere encrypted to keep them. It offers only
 * while this Desktop holds Code control. */
export class DesktopHostWrites {
  private offers: Offer[] = [];
  private registration?: HostReadRegistration;
  private targets?: () => HostWriteTarget[];
  private identity?: string;
  private pair?: Pair;
  private reachable = false;
  private connections = 0;
  private controlKey?: string;
  private controlTenure = 0;
  private last?: { key: string; at: number; ok: boolean };
  private offering?: Promise<void>;
  private lifecycle = new AbortController();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private closing?: Promise<void>;
  private found?: { path: string; dev: number; ino: number };
  private looking?: Promise<string | undefined>;
  private link?: Kept['link'];
  private offeredFeatures?: string[];
  private restoring = false;
  private restored = false;
  private changed?: () => void;
  /** Ends a save or a restore that began before the offers were dropped. */
  private generation = 0;
  private savedAt = 0;
  private probed = { at: 0, ino: 0 };
  private ticking = false;
  private readonly now: () => number;
  private readonly uptime: () => number;

  constructor(private readonly options: {
    apiUrl: string;
    release: string;
    directory: string;
    current(): { view: ConnectionView; credential?: string };
    localLink(): Promise<{ id: string; proof: string } | undefined>;
    fetch?: typeof fetch;
    now?: () => number;
    /** Seconds since the Mac started. */
    uptime?: () => number;
    /** Given only when offers should outlast this process. */
    kept?: Pick<KeptHostWrites, 'load' | 'save' | 'clear'>;
  }) { this.now = options.now ?? Date.now; this.uptime = options.uptime ?? uptime; }

  /** The workbench names the conversations a grant may cover, and hears when saved offers change. */
  bind(targets: () => HostWriteTarget[], changed?: () => void) { this.targets = targets; this.changed = changed; }

  get keeps() { return !!this.options.kept; }

  /** What the computer could do when the saved offers were made. */
  get features() { return this.offers.length ? this.offeredFeatures : undefined; }

  update(registration?: HostReadRegistration) {
    if (this.closed) return;
    this.registration = registration;
    if (!this.timer) {
      this.timer = setInterval(() => void this.tick(), tickMs);
      this.timer.unref?.();
    }
    return this.refresh();
  }

  /** Ends every bearer. The daemon is told when it can be reached, which needs no relay. */
  invalidate() {
    this.lifecycle.abort();
    this.lifecycle = new AbortController();
    this.identity = undefined;
    this.pair = undefined;
    this.offering = undefined;
    return this.forget();
  }

  close() {
    return this.closing ??= this.finishClose();
  }

  private async finishClose() {
    this.closed = true;
    clearInterval(this.timer);
    const { kept } = this.options;
    if (!kept) return void this.invalidate();
    // Quitting is not signing out. The saved offers stay for the next start.
    const hadOffers = this.offers.length > 0;
    this.offers = this.offers.filter(offer => this.age(offer) < SAME_HOST_OFFLINE_WRITE_MS);
    const saved = this.offers.length ? this.persist() : hadOffers ? kept.clear().catch(() => {}) : undefined;
    this.lifecycle.abort();
    this.offers = [];
    if (saved) {
      const deadline = AbortSignal.timeout(closeSaveMs);
      await within(saved, deadline);
      if (deadline.aborted) this.generation++;
    }
  }

  /** Without keeping, the workbench has nothing new to hear. */
  private notify() { if (this.options.kept) this.changed?.(); }

  private async forget() {
    const tokens = this.offers.map(offer => offer.token);
    this.offers = [];
    this.last = undefined;
    this.generation++;
    void this.options.kept?.clear().catch(() => {});
    if (!tokens.length) return;
    this.notify();
    const socket = await discoverHostReadSocket(this.options.directory).catch(() => undefined);
    if (socket) await Promise.all(tokens.map(token => post(socket, token, '/revoke')));
  }

  /** Drops what the current sign-in, pairing and control no longer allow. */
  private observe() {
    if (this.closed) return;
    const { view, credential } = this.options.current();
    const identity = view.auth === 'signed-in' && !view.signInRequired && credential && view.account && view.device &&
      view.compatibility !== 'blocked' && view.compatibility !== 'updating'
      ? JSON.stringify([sha256Hex(credential), view.account.id, view.device.id]) : undefined;
    const computer = view.presence?.computer;
    const runtime = view.presence?.runtime;
    const pair = computer ? { computer: computer.id, pairedAt: computer.pairedAt, protocol: runtime?.protocol,
      version: runtime?.appVersion } : undefined;
    const before = this.pair;
    const changed = !!before && !!pair && repaired(before, pair);
    if (!identity || (this.identity && this.identity !== identity) || changed || view.presence?.computer === null) {
      if (this.identity || this.offers.length) void this.invalidate();
    }
    this.identity = identity;
    if (identity && pair) this.pair = { ...pair, protocol: pair.protocol ?? this.pair?.protocol,
      version: pair.version ?? this.pair?.version };
    const reachable = view.connected && !!view.presence?.daemonConnected;
    if (reachable && !this.reachable) this.connections++;
    this.reachable = reachable;
    // Keep the last controller observation across a dropped link. A change seen
    // while connected ends the tenure even if the offer list is still empty.
    const presence = view.connected ? view.presence : null;
    const anotherController = !!presence?.controllerId && presence.controllerId !== presence.deviceId;
    if (presence) {
      const key = JSON.stringify([presence.controllerId, presence.deviceId, presence.controlRevision, presence.readOnly]);
      const changed = key !== this.controlKey;
      if (changed) {
        this.controlKey = key;
        this.controlTenure++;
      }
      if (anotherController && (changed || this.offers.length)) void this.forget();
    }
    if (identity && !anotherController && this.options.kept && !this.restored) {
      this.restored = this.restoring = true;
      void this.restore(identity).catch(() => {}).finally(() => { this.restoring = false; });
    }
  }

  private refresh() {
    this.observe();
    if (this.offering || this.closed) return this.offering;
    const task = this.offer(this.lifecycle.signal).catch(() => { /* Retried on a later tick. */ })
      .finally(() => { if (this.offering === task) this.offering = undefined; });
    return this.offering = task;
  }

  private age(offer: Offer) {
    return Math.max(this.now() - offer.at, offer.age + Math.max(0, this.uptime() - offer.since) * 1000);
  }

  private async persist() {
    const { kept } = this.options;
    const { offers, identity, link, pair, generation } = this;
    if (!kept) return;
    // Closing empties the list, which must not read as there being nothing to keep.
    if (!offers.length || !identity || !link || !pair) {
      if (!this.closed) await kept.clear().catch(() => {});
      return;
    }
    this.savedAt = this.now();
    try {
      await kept.save({ identity, release: this.options.release, apiUrl: this.options.apiUrl, link, pair,
        features: this.offeredFeatures ?? [], seen: this.savedAt, uptime: this.uptime(),
        offers: offers.map(offer => ({ token: offer.token, at: offer.at, age: this.age(offer), worktrees: offer.worktrees,
          checkouts: offer.checkouts })),
      }, () => generation === this.generation);
    } catch {
      // A failed save should clear its old file unless the grant was already invalidated.
      if (generation === this.generation) await kept.clear().catch(() => {});
    }
  }

  /** Reads back what an earlier process saved, for this sign-in, pairing and Mac only. */
  private async restore(identity: string) {
    const kept = this.options.kept!, generation = this.generation;
    const saved = await kept.load().catch(() => null);
    if (saved === undefined) return;
    const link = saved && await this.options.localLink().catch(() => undefined);
    if (generation !== this.generation || this.closed) return;
    const now = this.now(), up = this.uptime();
    const away = saved ? Math.max(now - saved.seen, up >= saved.uptime ? (up - saved.uptime) * 1000 : 0) : 0;
    const usable = saved && saved.identity === identity && saved.release === this.options.release &&
      saved.apiUrl === this.options.apiUrl && link && link.id === saved.link.id && sha256Hex(link.proof) === saved.link.proof &&
      !(this.pair && repaired(saved.pair, this.pair)) && now >= saved.seen - clockSlackMs;
    const offers = usable ? saved.offers.map(offer => ({ token: offer.token, at: offer.at, worktrees: offer.worktrees,
      checkouts: offer.checkouts, age: Math.max(now - offer.at, offer.age + away), since: up, confirmed: false }))
      .filter(offer => offer.age < SAME_HOST_OFFLINE_WRITE_MS) : [];
    if (!usable || !offers.length) {
      // An offer made while this was being read has its own save.
      if (!this.offers.length) await kept.clear().catch(() => {});
      return;
    }
    this.link ??= saved.link;
    this.pair ??= saved.pair;
    this.offeredFeatures ??= saved.features;
    this.offers = [...this.offers, ...offers].slice(0, offerLimit);
    await this.confirm();
    this.persist();
    this.notify();
  }

  /** Asks the agent which saved offer it still holds. Its grants are in memory, so a restart ends them. */
  private async confirm() {
    const socket = await within(this.socketPath(), AbortSignal.timeout(patient.open));
    this.probed = { at: this.now(), ino: this.found?.ino ?? 0 };
    if (!socket) return;
    for (const offer of [...this.offers]) {
      const verified = await post(socket, offer.token, '/verify', offer.worktrees[0] ?? { repoId: offer.checkouts?.[0] });
      if (!verified) this.found = undefined;
      if (!verified || verified.status === 503 || !this.offers.includes(offer)) return;
      if (verified.status === 200) { offer.confirmed = true; return; }
      if (verified.status === 403) this.refused(offer);
    }
  }

  /** The agent refused this offer. One too old to still be waiting to be claimed has ended. */
  private refused(offer: Offer) {
    if (!this.options.kept) return;
    const confirmed = offer.confirmed;
    offer.confirmed = false;
    const ended = this.age(offer) > HOST_READ_CONTROL_MS;
    if (ended) {
      this.offers = this.offers.filter(item => item !== offer);
      this.persist();
    }
    if (ended || confirmed) this.notify();
  }

  /** Run by the timer. Saved offers are also expired, rechecked and recorded here. */
  async tick() {
    await this.refresh();
    if (!this.options.kept || this.ticking || this.restoring || this.closed || !this.offers.length) return;
    this.ticking = true;
    try {
      const live = this.offers.filter(offer => this.age(offer) < SAME_HOST_OFFLINE_WRITE_MS);
      if (live.length !== this.offers.length) {
        this.offers = live;
        this.persist();
        this.notify();
      } else if (this.now() - this.savedAt >= HOST_WRITE_RENEW_MS) this.persist();
      if (!this.offers.length || this.reachable) return;
      const link = await this.options.localLink().catch(() => undefined);
      if (this.link && (!link || link.id !== this.link.id || sha256Hex(link.proof) !== this.link.proof))
        return void await this.forget();
      const socket = await within(this.socketPath(), AbortSignal.timeout(patient.open));
      if (!socket) return;
      // A new socket is a new agent process, which holds none of the earlier grants.
      const restarted = !!this.probed.ino && this.found?.ino !== this.probed.ino;
      if (restarted) for (const offer of this.offers) offer.confirmed = false;
      if (restarted || (!this.offers.some(offer => offer.confirmed) && this.now() - this.probed.at >= retryMs)) {
        await this.confirm();
        this.notify();
      }
    } finally { this.ticking = false; }
  }

  private ready() {
    const { view, credential } = this.options.current();
    const { registration } = this;
    const presence = view.presence;
    if (!this.identity || !registration || credential !== registration.credential || !view.connected ||
        view.workReady === false || !presence?.daemonConnected || presence.readOnly !== false ||
        presence.controllerId !== presence.deviceId || !presence.controllerId || presence.runtime?.managedUpdates !== 1 ||
        !presence.runtime.appVersion || !presence.computer || presence.computer.id !== view.localComputerId ||
        presence.computer.id !== registration.link.id || view.device?.id !== registration.deviceId ||
        !isHostedApiUrl(this.options.apiUrl)) return;
    return { registration, controlRevision: presence.controlRevision };
  }

  private async offer(lifecycle: AbortSignal) {
    const ready = this.ready();
    if (!ready || !this.targets) return;
    const { registration } = ready;
    const targets = this.targets();
    const features = this.options.current().view.presence?.runtime?.features;
    const worktrees = targets.filter((item): item is HostWriteWorktree => !!item.workerId)
      .sort((a, b) => b.workerId.localeCompare(a.workerId)).slice(0, HOST_WRITE_WORKTREES);
    const main = features?.includes(SAME_HOST_MAIN_FEATURE)
      ? targets.flatMap(item => item.workerId ? [] : [item.repoId]).sort().slice(0, HOST_WRITE_WORKTREES) : [];
    if (!worktrees.length && !main.length) return;
    // A reconnect or a control change starts a new controller tenure, which needs a new grant.
    const key = JSON.stringify([this.identity, this.pair, this.connections, ready.controlRevision, worktrees, main]);
    if (this.last?.key === key && this.now() - this.last.at < (this.last.ok ? HOST_WRITE_RENEW_MS : retryMs)) return;
    const { generation, connections, controlTenure } = this;
    const current = () => {
      this.observe();
      return !lifecycle.aborted && generation === this.generation && connections === this.connections && controlTenure === this.controlTenure;
    };
    const matchesLink = (link?: HostReadRegistration['link']): link is HostReadRegistration['link'] =>
      !!link && link.id === registration.link.id && link.proof === registration.link.proof;
    const link = await this.options.localLink();
    if (!current() || !matchesLink(link)) return;
    const token = randomBytes(32).toString('hex');
    const at = this.now(), since = this.uptime();
    this.last = { key, at, ok: false };
    const send = (checkouts?: string[]) => (this.options.fetch ?? fetch)(new URL(HOST_WRITE_CONTROL_PATH, this.options.apiUrl), {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([lifecycle, AbortSignal.timeout(15_000)]),
      body: JSON.stringify(HostWriteOfferSchema.parse({ release: this.options.release, tokenDigest: sha256Hex(token),
        scope: 'code:write', worktrees, checkouts })),
      headers: { Authorization: `Bearer ${registration.credential}`, 'Content-Type': 'application/json',
        [DEVICE_INSTALLATION_PROOF_HEADER]: registration.installationProof,
        [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: registration.link.proof },
    });
    let checkouts = main.length ? main : undefined;
    let response = await send(checkouts);
    if (!current()) return;
    // A service from before Main can't read an offer that names it. The worktrees are offered alone.
    if (checkouts && (response.status === 400 || response.status === 413)) {
      if (!worktrees.length) return void (this.last = { key, at, ok: true });
      const retryLink = await this.options.localLink();
      if (!current() || !matchesLink(retryLink)) return;
      checkouts = undefined;
      response = await send();
    }
    if (!current()) return;
    if (response.status === 202) {
      const latestLink = await this.options.localLink();
      if (!current() || !matchesLink(latestLink)) return;
      this.last = { key, at, ok: true };
      this.offers = [{ token, at, age: 0, since, confirmed: false, worktrees, checkouts }, ...this.offers].slice(0, offerLimit);
      this.link = { id: link.id, proof: sha256Hex(link.proof) };
      this.offeredFeatures = features;
      this.persist();
    } else if (response.status < 500 && response.status !== 429) {
      // The service refused this Desktop. Keep no earlier grant from it.
      const forgotten = this.forget();
      this.last = { key, at, ok: false };
      await forgotten;
    }
  }

  /** Discovery checks permissions by running `ls`, so its answer is kept while the same socket stays private. */
  private async socketPath() {
    const { found } = this;
    if (found) {
      const info = await lstat(found.path).catch(() => undefined);
      if (info?.isSocket() && info.dev === found.dev && info.ino === found.ino && info.uid === process.getuid?.() &&
          !(info.mode & 0o022)) return found.path;
      this.found = undefined;
    }
    return this.looking ??= (async () => {
      const path = await discoverHostReadSocket(this.options.directory);
      if (!path) return;
      const { dev, ino } = await lstat(path);
      this.found = { path, dev, ino };
      return path;
    })().catch(() => undefined).finally(() => { this.looking = undefined; });
  }

  private live(target: HostWriteTarget) {
    return this.offers.filter(offer => this.age(offer) < SAME_HOST_OFFLINE_WRITE_MS && covers(offer, target));
  }

  /** Whether a send to this conversation could be tried without the relay. */
  covers(target: HostWriteTarget) { return this.live(target).length > 0; }

  /** Whether the agent has confirmed one of them, for a conversation Desktop only knows from this Mac. */
  holds(target: HostWriteTarget) { return this.live(target).some(offer => offer.confirmed); }

  /** A route the daemon on this Mac confirms right now, or none. None is not a refusal. */
  async route(target: HostWriteTarget, limits = patient): Promise<HostWriteRoute | undefined> {
    this.observe();
    const lifecycle = this.lifecycle.signal;
    const offers = this.live(target);
    if (!offers.length) return;
    const deadline = AbortSignal.timeout(limits.open);
    const socket = await within(this.socketPath(), deadline);
    if (!socket) return;
    for (const offer of offers) {
      const { token } = offer;
      const verified = await post(socket, token, '/verify', target, deadline);
      if (lifecycle.aborted) return;
      // Nothing answered in time. The agent may have restarted, so look for its socket again.
      if (!verified) this.found = undefined;
      if (!verified || verified.status === 503) return;
      if (verified.status === 403) this.refused(offer);
      const granted = verified.status === 200 ? scopeSchema.safeParse(verified.body) : undefined;
      if (!granted?.success) continue;
      const { peer } = granted.data;
      const { view } = this.options.current();
      if (peer.accountId !== view.account?.id || peer.computerId !== view.localComputerId) return;
      // Remembered so the timer notices a new agent process.
      this.probed = { at: this.now(), ino: this.found?.ino ?? this.probed.ino };
      if (!offer.confirmed) { offer.confirmed = true; this.notify(); }
      const exchange = async (path: '/send' | '/receipt', input: CodeSendMessage): Promise<CodeSendReply> => {
        if (lifecycle.aborted) return unconfirmed;
        const { id, repoId, workerId, revision, body, digest } = input;
        const reply = await post(socket, token, path, { id, repoId, workerId, revision, body, digest },
          // Attachments need time to cross the socket and be read.
          AbortSignal.timeout(limits.answer + Math.ceil(body.length / 20_000)));
        if (!reply) this.found = undefined;
        // A 403 means this grant ended before anything was judged. A judged refusal is a `denied` reply.
        if (reply?.status !== 200) return unconfirmed;
        const parsed = HostWriteReplySchema.safeParse(reply.body);
        return parsed.success ? parsed.data : unreadable;
      };
      const output: HostWriteRoute['output'] = async turns => {
        if (lifecycle.aborted) return;
        const reply = await post(socket, token, '/output', { repoId: target.repoId, workerId: target.workerId, turns },
          AbortSignal.timeout(limits.answer), outputLimit);
        if (lifecycle.aborted || reply?.status !== 200) return;
        const parsed = HostWriteOutputReplySchema.safeParse(reply.body);
        return parsed.success ? parsed.data.frames : undefined;
      };
      const act: HostWriteRoute['act'] = async request => {
        if (lifecycle.aborted) return 'unjudged';
        const reply = await post(socket, token, '/action', { repoId: target.repoId, workerId: target.workerId, request },
          AbortSignal.timeout(limits.answer + Math.ceil(JSON.stringify(request).length / 20_000)), outputLimit);
        if (!reply) { this.found = undefined; return 'uncertain'; }
        // The grant ended or control could not be judged, so the agent did nothing.
        if (reply.status === 403 || reply.status === 503) return 'unjudged';
        const parsed = reply.status === 200 ? HostWriteActionReplySchema.safeParse(reply.body) : undefined;
        return parsed?.success ? parsed.data : 'uncertain';
      };
      return { scope: peer, send: input => exchange('/send', input), receipt: input => exchange('/receipt', input), output, act };
    }
  }
}
