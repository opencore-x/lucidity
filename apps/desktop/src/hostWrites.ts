import { randomBytes } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { request } from 'node:http';
import {
  DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER, HOST_WRITE_CONTROL_PATH, HOST_WRITE_RENEW_MS,
  HOST_WRITE_WORKTREES, HostWriteActionReplySchema, HostWriteOfferSchema, HostWriteOutputReplySchema, HostWriteReplySchema, isHostedApiUrl, SAME_HOST_OFFLINE_WRITE_MS,
  type CodeReadScope, type CodeSendReply, type FrozenCodeSend, type HostWriteWorktree, type HostWriteOutput,
} from '@lucidity/shared';
import { discoverHostReadSocket } from '@lucidity/shared/host-read-discovery';
import { z } from 'zod';
import { hostReadPrincipal as sha256Hex } from './hostReadCredential.js';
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
  send(input: FrozenCodeSend): Promise<CodeSendReply>;
  receipt(input: FrozenCodeSend): Promise<CodeSendReply>;
  /** What the named turns of this worktree have saved since each cursor, or nothing when unreachable. */
  output(turns: HostWriteOutput['turns']): Promise<HostWriteFrame[] | undefined>;
  /** Stop, steer, a queue action or an approval. `unjudged` means nothing happened. */
  act(request: { id: string }): Promise<HostWriteAnswer>;
};
export type HostWriteAnswer = z.infer<typeof HostWriteActionReplySchema> | 'unjudged' | 'uncertain';
export type HostWriteFrame = Record<string, unknown> & { requestId: string; seq: number };

/** How long one direct attempt may take to find the agent, and then to be answered. */
export type HostWriteLimits = { open: number; answer: number };
const patient: HostWriteLimits = { open: 3000, answer: 3000 };
/** Room for one oversized frame, which the agent sends alone. */
const outputLimit = 32 * 1024 * 1024;

type Offer = { token: string; at: number; worktrees: HostWriteWorktree[] };
type Pair = { computer: string; pairedAt?: string; protocol?: number; version?: string };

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
 * quitting Desktop ends them. It offers only while this Desktop holds Code control. */
export class DesktopHostWrites {
  private offers: Offer[] = [];
  private registration?: HostReadRegistration;
  private worktrees?: () => HostWriteWorktree[];
  private identity?: string;
  private pair?: Pair;
  private reachable = false;
  private connections = 0;
  private last?: { key: string; at: number; ok: boolean };
  private offering?: Promise<void>;
  private lifecycle = new AbortController();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private found?: { path: string; dev: number; ino: number };
  private looking?: Promise<string | undefined>;
  private readonly now: () => number;

  constructor(private readonly options: {
    apiUrl: string;
    release: string;
    directory: string;
    current(): { view: ConnectionView; credential?: string };
    localLink(): Promise<{ id: string; proof: string } | undefined>;
    fetch?: typeof fetch;
    now?: () => number;
  }) { this.now = options.now ?? Date.now; }

  /** The workbench names the worktrees a grant may cover. */
  bind(worktrees: () => HostWriteWorktree[]) { this.worktrees = worktrees; }

  update(registration?: HostReadRegistration) {
    if (this.closed) return;
    this.registration = registration;
    if (!this.timer) {
      this.timer = setInterval(() => void this.refresh(), tickMs);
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
    this.closed = true;
    clearInterval(this.timer);
    void this.invalidate();
  }

  private async forget() {
    const tokens = this.offers.map(offer => offer.token);
    this.offers = [];
    this.last = undefined;
    if (!tokens.length) return;
    const socket = await discoverHostReadSocket(this.options.directory).catch(() => undefined);
    if (socket) await Promise.all(tokens.map(token => post(socket, token, '/revoke')));
  }

  /** Drops what the current sign-in, pairing and control no longer allow. */
  private observe() {
    const { view, credential } = this.options.current();
    const identity = view.auth === 'signed-in' && !view.signInRequired && credential && view.account && view.device &&
      view.compatibility !== 'blocked' && view.compatibility !== 'updating'
      ? JSON.stringify([sha256Hex(credential), view.account.id, view.device.id]) : undefined;
    const computer = view.presence?.computer;
    const runtime = view.presence?.runtime;
    const pair = computer ? { computer: computer.id, pairedAt: computer.pairedAt, protocol: runtime?.protocol,
      version: runtime?.appVersion } : undefined;
    const before = this.pair;
    const changed = !!before && !!pair && (before.computer !== pair.computer || before.pairedAt !== pair.pairedAt ||
      (before.protocol !== undefined && pair.protocol !== undefined && before.protocol !== pair.protocol) ||
      (before.version !== undefined && pair.version !== undefined && before.version !== pair.version));
    if (!identity || (this.identity && this.identity !== identity) || changed || view.presence?.computer === null) {
      if (this.identity || this.offers.length) void this.invalidate();
    }
    this.identity = identity;
    if (identity && pair) this.pair = { ...pair, protocol: pair.protocol ?? this.pair?.protocol,
      version: pair.version ?? this.pair?.version };
    const reachable = view.connected && !!view.presence?.daemonConnected;
    if (reachable && !this.reachable) this.connections++;
    this.reachable = reachable;
    // Another device holds control. Only what the relay said while connected counts.
    const presence = view.connected ? view.presence : null;
    if (presence?.controllerId && presence.controllerId !== presence.deviceId && this.offers.length) void this.forget();
  }

  private refresh() {
    this.observe();
    if (this.offering || this.closed) return this.offering;
    const task = this.offer(this.lifecycle.signal).catch(() => { /* Retried on a later tick. */ })
      .finally(() => { if (this.offering === task) this.offering = undefined; });
    return this.offering = task;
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
    if (!ready || !this.worktrees) return;
    const { registration } = ready;
    const worktrees = this.worktrees().sort((a, b) => b.workerId.localeCompare(a.workerId)).slice(0, HOST_WRITE_WORKTREES);
    if (!worktrees.length) return;
    // A reconnect or a control change starts a new controller tenure, which needs a new grant.
    const key = JSON.stringify([this.identity, this.pair, this.connections, ready.controlRevision, worktrees]);
    if (this.last?.key === key && this.now() - this.last.at < (this.last.ok ? HOST_WRITE_RENEW_MS : retryMs)) return;
    const link = await this.options.localLink();
    if (lifecycle.aborted || link?.id !== registration.link.id || link.proof !== registration.link.proof) return;
    const token = randomBytes(32).toString('hex');
    const at = this.now();
    this.last = { key, at, ok: false };
    const response = await (this.options.fetch ?? fetch)(new URL(HOST_WRITE_CONTROL_PATH, this.options.apiUrl), {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([lifecycle, AbortSignal.timeout(15_000)]),
      body: JSON.stringify(HostWriteOfferSchema.parse({ release: this.options.release, tokenDigest: sha256Hex(token),
        scope: 'code:write', worktrees })),
      headers: { Authorization: `Bearer ${registration.credential}`, 'Content-Type': 'application/json',
        [DEVICE_INSTALLATION_PROOF_HEADER]: registration.installationProof,
        [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: registration.link.proof },
    });
    if (lifecycle.aborted) return;
    if (response.status === 202) {
      this.last = { key, at, ok: true };
      this.offers = [{ token, at, worktrees }, ...this.offers].slice(0, offerLimit);
    } else if (response.status < 500 && response.status !== 429) {
      // The service refused this Desktop. Keep no earlier grant from it.
      await this.forget();
      this.last = { key, at, ok: false };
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

  private live(target: HostWriteWorktree) {
    return this.offers.filter(offer => offer.at + SAME_HOST_OFFLINE_WRITE_MS > this.now() &&
      offer.worktrees.some(item => item.repoId === target.repoId && item.workerId === target.workerId));
  }

  /** Whether a send to this worktree could be tried without the relay. */
  covers(target: HostWriteWorktree) { return this.live(target).length > 0; }

  /** A route the daemon on this Mac confirms right now, or none. None is not a refusal. */
  async route(target: HostWriteWorktree, limits = patient): Promise<HostWriteRoute | undefined> {
    this.observe();
    const lifecycle = this.lifecycle.signal;
    const offers = this.live(target);
    if (!offers.length) return;
    const deadline = AbortSignal.timeout(limits.open);
    const socket = await within(this.socketPath(), deadline);
    if (!socket) return;
    for (const { token } of offers) {
      const verified = await post(socket, token, '/verify', target, deadline);
      if (lifecycle.aborted) return;
      // Nothing answered in time. The agent may have restarted, so look for its socket again.
      if (!verified) this.found = undefined;
      if (!verified || verified.status === 503) return;
      const granted = verified?.status === 200 ? scopeSchema.safeParse(verified.body) : undefined;
      if (!granted?.success) continue;
      const { peer } = granted.data;
      const { view } = this.options.current();
      if (peer.accountId !== view.account?.id || peer.computerId !== view.localComputerId) return;
      const exchange = async (path: '/send' | '/receipt', input: FrozenCodeSend): Promise<CodeSendReply> => {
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
