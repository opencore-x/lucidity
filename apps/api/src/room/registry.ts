/**
 * The room's routing core (#255), factored out of all I/O so it is unit-testable
 * without WebSockets, auth, or a DB. It maps a userId to that user's two peers —
 * the phone and the daemon — and forwards messages between them OPAQUELY: it
 * does not interpret prompt/reply text. Frames remain readable at the relay;
 * this forwarding policy is not end-to-end encryption.
 *
 * On the daemon→phone direction it ALSO buffers each in-flight turn's frames and
 * replays them when the phone (re)joins (#88): the socket is only a *view* over
 * server-held turn state, so a screen-lock/backgrounding blip mid-turn no longer
 * drops the frames the daemon emits meanwhile — crucially the terminal `done`
 * that carries the full answer. To buffer/evict it reads ONLY the routing header
 * of a frame (`requestId`, and `type`/`kind` to know when a turn ends) — never the
 * prompt/reply text. See {@link readRouting}.
 *
 * The `seq` a frame carries is authored by the DAEMON (in its durable turn log), not
 * here: this relay forwards and replays frames byte-for-byte, so the same `seq` is seen
 * on a live forward, a replay-on-rejoin, and a daemon `pull`. That identity is what lets
 * the phone de-dup across all three; a relay that re-stamped `seq` would break it.
 *
 * Single-instance, in-memory by design: Render has no sticky sessions, so one
 * `Map` is correct for ONE instance only. A multi-instance Redis backplane is
 * deferred until paying revenue forces it (see the #267 spike). Memory is bounded
 * hard — per-user turn cap, per-turn frame/byte caps, and a TTL sweep — so a
 * daemon running for hours with the phone away can't grow the buffer without end.
 */

import { DEVICE_IDLE_MS, type DeviceActivity, type DeviceConflict, type ControlDeviceProfile, type ControlDevice } from '@lucidity/shared';

export type Role = 'phone' | 'daemon';

/** The minimal socket surface the registry needs — satisfied by Hono's WSContext. */
export interface PeerSocket {
  readonly readyState?: number;
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

interface RoomPeers {
  phone?: PeerSocket;
  daemon?: PeerSocket;
  /** Human-friendly name of the daemon's machine (e.g. "Mac Mini"), for the phone's
   *  presence UI. Set when the daemon joins, cleared when it leaves. */
  daemonMachine?: string;
  /** Which physical device holds each role, when it identified itself. This is the whole
   *  basis for telling "my own stale socket is reconnecting" apart from "a second device
   *  wants in" — see {@link RoomRegistry.join}. Absent for peers that send no id. */
  devices?: Partial<Record<Role, string>>;
  principals?: Partial<Record<Role, string>>;
  profiles?: Map<string, ControlDeviceProfile>;
  controlRevision?: number;
  lastInputAt?: number;
  foreground?: boolean;
}

/** What a joining peer tells the relay about itself. */
export interface JoinOptions {
  /** Daemon only: friendly machine name for the phone's presence UI. */
  machine?: string;
  /** Stable per-install id. The phone sends one; the daemon doesn't. */
  deviceId?: string;
  /** Set by the authenticator. A copied device ID cannot claim another sign-in's control. */
  principal?: string;
  /** "The human is on THIS device now" — take the room from whoever holds it. */
  takeover?: boolean;
  observe?: boolean;
  /** Start as an observer unless this device already owns control or explicitly claims it. */
  explicitControl?: boolean;
  automaticControl?: boolean;
  profile?: ControlDeviceProfile;
}

/** Close code for a peer turned away because another device holds the room. Distinct from
 *  4409 (you held it and lost it) so the two read apart in the phone's diagnostics — but the
 *  in-band {@link DeviceConflict} frame, not this, is what the client acts on. */
export const CLOSE_OTHER_DEVICE = 4410;

/** Tell a peer why it's about to be closed. Best-effort by definition: the socket we're
 *  notifying is often the one that already went away, and a throw here must never take down
 *  the join that triggered it. */
function notify(socket: PeerSocket, outcome: DeviceConflict['outcome']): void {
  try {
    socket.send(
      JSON.stringify({
        type: 'device_conflict',
        outcome,
      } satisfies DeviceConflict),
    );
  } catch {
    // the peer is already gone — the close below is a formality
  }
}

/** What the phone needs to render a transparent connection state. */
export interface Presence {
  daemonConnected: boolean;
  machine: string | null;
}

export interface RoomStats {
  users: number;
  phones: number;
  daemons: number;
  paired: number;
}

/** Tunables for the replay buffer — overridable in tests (small caps + a fake clock). */
export interface RoomRegistryOptions {
  /** Clock seam so TTL eviction is testable without real time. Defaults to `Date.now`. */
  now?: () => number;
  /** How long a buffered turn stays replayable. Matches the phone's LOST_GRACE_MS (30 min). */
  ttlMs?: number;
  /** Max concurrently-buffered turns per user; a new turn past this evicts the oldest. */
  maxTurnsPerUser?: number;
  /** Max non-terminal frames retained per turn (the terminal frame is always kept). */
  maxFramesPerTurn?: number;
  /** Max bytes of retained frames per turn (the terminal frame is always kept). */
  maxBytesPerTurn?: number;
}

const DEFAULT_TTL_MS = 30 * 60 * 1000; // matches the phone's LOST_GRACE_MS so a turn stays replayable as long as the phone waits
const DEFAULT_MAX_TURNS_PER_USER = 8;
const DEFAULT_MAX_FRAMES_PER_TURN = 1000;
const DEFAULT_MAX_BYTES_PER_TURN = 512 * 1024;

/** Frame `type`s that terminate a turn — once one is *delivered* to a live phone
 *  (or replayed on rejoin) the turn's buffer is dropped. */
const TERMINAL_TYPES = new Set(['done', 'error', 'cancelled']);
const TURN_REQUEST_KINDS = new Set(['ask', 'briefing', 'clone', 'code']);

function startedTurn(data: string | ArrayBuffer | Uint8Array): string | undefined {
  if (typeof data !== 'string' || data.length > 128 * 1024) return;
  try {
    const { kind, id } = JSON.parse(data) as { kind?: unknown; id?: unknown };
    if (typeof kind === 'string' && TURN_REQUEST_KINDS.has(kind) &&
        typeof id === 'string' && id.length <= 128) return id;
  } catch { /* Other frames pass through unchanged. */ }
}

/** The routing header of a daemon→phone frame — everything the relay is allowed to
 *  read to buffer/evict it, and nothing else. */
interface Routing {
  requestId: string;
  /** True if this frame ends the turn (a done/error/cancelled event, or any buffered
   *  `kind` reply). code_result/clone_result are NOT terminal — a `done` follows. */
  terminal: boolean;
}

/**
 * Read ONLY the routing header of a daemon→phone frame: its `requestId` and whether
 * it terminates the turn (from `type`/`kind`). This is the deliberate, minimal
 * extension of the relay's "read the correlation id only" surface ({@link requestIdOf}
 * in index.ts): it classifies a frame for buffering/eviction from the envelope alone
 * and does not inspect prompt/reply text. The underlying JSON is still accessible
 * to the relay. Returns null for
 * anything that isn't a correlated JSON turn frame (keepalives, binary, uncorrelated
 * control frames) — those are forwarded byte-for-byte and never buffered.
 */
function readRouting(data: string | ArrayBuffer | Uint8Array): Routing | null {
  if (typeof data !== 'string') return null;
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(data) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    obj = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof obj.requestId !== 'string') return null;
  const type = obj.type;
  const terminal =
    (typeof type === 'string' && TERMINAL_TYPES.has(type)) ||
    typeof obj.kind === 'string';
  return { requestId: obj.requestId, terminal };
}

interface Turn {
  /** The daemon's frames, verbatim (the daemon already stamped each with a `seq`), sent
   *  byte-for-byte on live-forward and replay. */
  frames: string[];
  bytes: number;
  terminated: boolean;
  createdAt: number;
}

export class RoomRegistry {
  private readonly automatic = new WeakSet<PeerSocket>();
  private readonly socketPrincipals = new WeakMap<PeerSocket, string>();

  automaticControl(socket: PeerSocket): boolean { return this.automatic.has(socket); }

  readOnly(userId: string, socket: PeerSocket): boolean {
    return this.isObserver(userId, socket) && !this.automatic.has(socket);
  }

  /** Connection liveness never renews human attention. A foreground claim is weak;
   * actual input or an action can transfer attention immediately without closing peers. */
  activity(userId: string, socket: PeerSocket, state: DeviceActivity): boolean {
    const r = this.rooms.get(userId);
    if (!r || !this.automatic.has(socket) || !this.phones(userId).includes(socket)) return false;
    if (state === 'background') {
      if (r.phone === socket) r.foreground = false;
      return false;
    }
    if (state === 'foreground' && r.phone && r.phone !== socket && r.foreground !== false &&
      this.now() - (r.lastInputAt ?? this.now()) < DEVICE_IDLE_MS) return false;
    if (state === 'input') r.lastInputAt = this.now();
    if (r.phone === socket) { r.foreground = true; return false; }
    const observers = this.observers.get(userId)!;
    const id = observers.get(socket);
    if (!id) return false;
    if (r.phone) observers.set(r.phone, r.devices?.phone);
    observers.delete(socket);
    r.phone = socket;
    (r.devices ??= {}).phone = id;
    (r.principals ??= {}).phone = this.socketPrincipals.get(socket);
    r.foreground = true;
    r.controlRevision = (r.controlRevision ?? 0) + 1;
    r.lastInputAt = this.now();
    return true;
  }
  forgetAccount(userId: string): void {
    const room = this.rooms.get(userId);
    const peers = new Set([room?.phone, room?.daemon, ...(this.observers.get(userId)?.keys() ?? [])]);
    this.rooms.delete(userId);
    this.observers.delete(userId);
    this.turns.delete(userId);
    for (const peer of peers) peer?.close(4401, 'Account deleted');
  }

  computerHasActiveTurns(userId: string): boolean {
    return this.presence(userId).daemonConnected &&
      [...(this.turns.get(userId)?.values() ?? [])].some(turn => !turn.terminated && this.now() - turn.createdAt <= this.ttlMs);
  }

  detachComputer(userId: string): PeerSocket | undefined {
    const daemon = this.peer(userId, 'daemon');
    if (daemon) this.leave(userId, 'daemon', daemon);
    this.turns.delete(userId);
    daemon?.close(4401, 'Computer disconnected');
    return daemon;
  }

  private readonly rooms = new Map<string, RoomPeers>();
  // Observers never acquire control merely by staying connected.
  private readonly observers = new Map<
    string,
    Map<PeerSocket, string | undefined>
  >();
  // Per-user buffered turns, keyed by requestId. Decoupled from `rooms` on purpose:
  // a turn must survive the phone leaving (that's the whole point) and even the
  // daemon leaving right after a `done`, so it can still be replayed on rejoin.
  // Insertion order = age, so the first entry is the oldest for cap eviction.
  private readonly turns = new Map<string, Map<string, Turn>>();

  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxTurnsPerUser: number;
  private readonly maxFramesPerTurn: number;
  private readonly maxBytesPerTurn: number;

  constructor(opts: RoomRegistryOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
    this.maxTurnsPerUser = opts.maxTurnsPerUser ?? DEFAULT_MAX_TURNS_PER_USER;
    this.maxFramesPerTurn =
      opts.maxFramesPerTurn ?? DEFAULT_MAX_FRAMES_PER_TURN;
    this.maxBytesPerTurn = opts.maxBytesPerTurn ?? DEFAULT_MAX_BYTES_PER_TURN;
  }

  private room(userId: string): RoomPeers {
    let r = this.rooms.get(userId);
    if (!r) {
      r = {};
      this.rooms.set(userId, r);
    }
    return r;
  }

  /**
   * Register a peer for (userId, role), and say whether it got the slot.
   *
   * A peer already holding the role is normally closed and replaced — last-writer-wins, so a
   * reconnecting phone/daemon cleanly takes over its own stale socket. The exception is a
   * genuinely DIFFERENT device (both sides carried a `deviceId` and they disagree): there the
   * incumbent keeps the room and the newcomer is turned away with {@link CLOSE_OTHER_DEVICE},
   * because two devices that each auto-reconnect evict each other about once a second forever
   * (#221). `takeover` is the newcomer saying the human is HERE now — it restores
   * last-writer-wins for that one dial, which is what the phone's "Use here" sends.
   *
   * The signed-in principal must still match for silent replacement. Older clients without
   * an installation ID can reconnect within the same sign-in. Close codes alone don't
   * survive the trip (the phone usually observes 1005).
   */
  join(
    userId: string,
    role: Role,
    socket: PeerSocket,
    opts: JoinOptions = {},
  ): boolean {
    const r = this.room(userId);
    const existing = r[role];
    const incumbentDevice = r.devices?.[role];
    const incumbentPrincipal = r.principals?.[role];
    const otherDevice = (!!incumbentPrincipal && opts.principal !== incumbentPrincipal) ||
      (!!opts.deviceId && !!incumbentDevice && opts.deviceId !== incumbentDevice);
    if (opts.principal) this.socketPrincipals.set(socket, opts.principal);
    if (role === 'phone' && opts.automaticControl && opts.deviceId) {
      this.automatic.add(socket);
      const observers = this.observers.get(userId) ?? new Map<PeerSocket, string | undefined>();
      this.observers.set(userId, observers);
      // Replace only this installation's retired connection, never a different device.
      for (const [peer, id] of observers) if (id === opts.deviceId && opts.principal === this.socketPrincipals.get(peer)) {
        observers.delete(peer); peer.close(4409, 'replaced by a newer connection');
      }
      if (r.phone && !otherDevice && incumbentDevice === opts.deviceId) {
        const previous = r.phone;
        r.phone = socket;
        previous.close(4409, 'replaced by a newer connection');
      } else {
        if (observers.size >= 8) { socket.close(4410, 'too many observers'); return false; }
        observers.set(socket, opts.deviceId);
      }
      this.identify(userId, socket, opts.profile);
      return true;
    }
    if (existing !== socket) {
      if (!opts.takeover && role === 'phone' && opts.observe &&
        (otherDevice || (opts.explicitControl && (!opts.deviceId || opts.deviceId !== incumbentDevice)))) {
        const observers =
          this.observers.get(userId) ??
          new Map<PeerSocket, string | undefined>();
        // Bound passive connections just like the replay buffers.
        if (observers.size >= 8) {
          socket.close(4410, 'too many observers');
          return false;
        }
        observers.set(socket, opts.deviceId);
        this.observers.set(userId, observers);
        this.identify(userId, socket, opts.profile);
        return true;
      }
      if (otherDevice && !opts.takeover) {
        notify(socket, 'rejected');
        socket.close(CLOSE_OTHER_DEVICE, 'another device is connected');
        return false;
      }
      // Only a real device swap is worth announcing. Replacing yourself is an ordinary
      // reconnect, and that socket is one the client already detached.
      if (existing) {
        if (otherDevice && this.automatic.has(existing)) {
          const observers = this.observers.get(userId) ?? new Map<PeerSocket, string | undefined>();
          observers.set(existing, incumbentDevice); this.observers.set(userId, observers);
        } else {
          if (otherDevice) notify(existing, 'evicted');
          existing.close(4409, 'replaced by a newer connection');
        }
      }
    }
    r[role] = socket;
    (r.principals ??= {})[role] = opts.principal;
    if (opts.deviceId) (r.devices ??= {})[role] = opts.deviceId;
    else delete r.devices?.[role];
    if (role === 'daemon') r.daemonMachine = opts.machine?.trim() || undefined;
    if (role === 'phone') this.identify(userId, socket, opts.profile);
    if (role === 'phone') { r.lastInputAt = this.now(); r.foreground = true; r.controlRevision = (r.controlRevision ?? 0) + 1; }
    return true;
  }

  identify(userId: string, socket: PeerSocket, profile?: ControlDeviceProfile): void {
    const r = this.rooms.get(userId);
    const id = r?.phone === socket ? r.devices?.phone : this.observers.get(userId)?.get(socket);
    if (!r || !id) return;
    const profiles = r.profiles ??= new Map();
    if (!profile && profiles.has(id)) return;
    profiles.delete(id);
    profiles.set(id, profile ?? { name: 'Other device', kind: 'desktop' });
    while (profiles.size > 32) profiles.delete(profiles.keys().next().value!);
  }

  controlPresence(userId: string, socket: PeerSocket): { automaticControl?: 1; controlRevision?: number; deviceId?: string; controllerId: string | null; devices: ControlDevice[] } {
    const r = this.rooms.get(userId);
    const observers = this.observers.get(userId);
    const connected = new Set(observers?.values());
    if (r?.phone) connected.add(r.devices?.phone);
    return {
      ...(this.automatic.has(socket) ? { automaticControl: 1 as const, controlRevision: r?.controlRevision ?? 0 } : {}),
      deviceId: r?.phone === socket ? r.devices?.phone : observers?.get(socket),
      controllerId: r?.devices?.phone ?? null,
      devices: [...(r?.profiles ?? [])].map(([id, profile]) => ({ id, ...profile, connected: connected.has(id) })),
    };
  }

  /**
   * Remove a peer. No-ops if `socket` is no longer the registered one (it was
   * already replaced), so a late close from a superseded connection can't evict
   * the live one. Empties the room entry when both peers are gone. Buffered turns
   * are intentionally NOT dropped here — they outlive the sockets (see `turns`).
   */
  leave(userId: string, role: Role, socket: PeerSocket): void {
    const observers = this.observers.get(userId);
    observers?.delete(socket);
    const r = this.rooms.get(userId);
    if (!r) return;
    if (r[role] === socket) {
      delete r[role];
      // Keep the controller's identity across a socket gap. Otherwise an idle
      // observer can steal control simply by reconnecting before the phone.
      if (role === 'daemon') {
        delete r.devices?.daemon;
        delete r.principals?.daemon;
        delete r.daemonMachine;
      }
    }
    if (!observers?.size) this.observers.delete(userId);
    if (!r.phone && !r.daemon && !observers?.size) this.rooms.delete(userId);
  }

  /** The peer socket for (userId, role), if connected — lets the server push a
   *  server-originated frame (e.g. presence) to one side without forwarding. */
  peer(userId: string, role: Role): PeerSocket | undefined {
    return this.rooms.get(userId)?.[role];
  }

  device(userId: string, role: Role): string | undefined {
    return this.rooms.get(userId)?.devices?.[role];
  }

  controllerPrincipal(userId: string): string | undefined {
    const phone = this.peer(userId, 'phone');
    return phone ? this.socketPrincipals.get(phone) : undefined;
  }

  isObserver(userId: string, socket: PeerSocket): boolean {
    return this.observers.get(userId)?.has(socket) ?? false;
  }
  phones(userId: string): PeerSocket[] {
    const controller = this.peer(userId, 'phone');
    return [
      ...(controller ? [controller] : []),
      ...(this.observers.get(userId)?.keys() ?? []),
    ];
  }

  /** Daemon presence + machine name for a user's phone to render. */
  presence(userId: string): Presence {
    const r = this.rooms.get(userId);
    const daemonConnected = !!r?.daemon && (r.daemon.readyState === undefined || r.daemon.readyState === 1);
    return { daemonConnected, machine: daemonConnected ? r?.daemonMachine ?? null : null };
  }

  /**
   * Forward `data` from one role to the other for the same user. Returns true if
   * a counterpart was connected and received it.
   *
   * Phone→daemon is unchanged opaque passthrough. Daemon→phone frames that parse as
   * a correlated turn frame are buffered for replay and delivered VERBATIM (the daemon
   * already stamped each with a `seq` — the relay never rewrites it); a terminal frame
   * delivered to a live phone evicts the turn. Everything else (binary, non-JSON,
   * uncorrelated) passes through byte-for-byte and is never buffered.
   */
  forward(
    userId: string,
    from: Role,
    data: string | ArrayBuffer | Uint8Array,
  ): boolean {
    const r = this.rooms.get(userId);
    const other = from === 'phone' ? r?.daemon : r?.phone;

    // Hold only a turn ID before the first daemon receipt so setup cannot race
    // a newly forwarded turn. The relay never retains the prompt.
    if (from === 'phone') {
      if (!other) return false;
      other.send(data);
      const requestId = startedTurn(data);
      if (requestId) this.buffer(userId, { requestId, terminal: false });
      return true;
    }

    // Every client can observe; only the controller may mutate active work.
    for (const observer of this.observers.get(userId)?.keys() ?? []) {
      try {
        observer.send(data);
      } catch {
        this.observers.get(userId)?.delete(observer);
      }
    }
    // Daemon→phone.
    const routing = readRouting(data);
    if (!routing) {
      if (!other) return false;
      other.send(data);
      return true;
    }
    // `data` is a string here (readRouting returns null for anything else).
    this.buffer(userId, routing, data as string);
    if (!other) return false; // phone away → the frame waits in the buffer
    other.send(data);
    if (routing.terminal) this.evict(userId, routing.requestId); // fully delivered live
    return true;
  }

  /**
   * Replay every still-open buffered turn for `userId` to a (re)joining phone, in
   * turn-age then seq order, so frames it missed while its socket was gone (incl.
   * the terminal `done`) are re-delivered. Frames the phone already processed are
   * dropped client-side by `seq`. A turn whose terminal frame is in the buffer is
   * evicted after replay (now delivered); a still-open turn stays so live
   * forwarding — which continues the same seq sequence — resumes seamlessly.
   */
  replayTo(userId: string, phone: PeerSocket): void {
    const userTurns = this.turns.get(userId);
    if (!userTurns) return;
    const now = this.now();
    for (const [requestId, turn] of [...userTurns]) {
      if (now - turn.createdAt > this.ttlMs) {
        userTurns.delete(requestId);
        continue;
      }
      for (const f of turn.frames) phone.send(f);
      if (turn.terminated && !this.isObserver(userId, phone))
        userTurns.delete(requestId);
    }
    if (userTurns.size === 0) this.turns.delete(userId);
  }

  /** Drop buffered turns older than the TTL across all users — a periodic freshness
   *  bound (called from the heartbeat) so a turn nobody reconnects to can't linger. */
  sweepExpired(): void {
    const now = this.now();
    for (const [userId, userTurns] of [...this.turns]) {
      for (const [requestId, turn] of [...userTurns]) {
        if (now - turn.createdAt > this.ttlMs) userTurns.delete(requestId);
      }
      if (userTurns.size === 0) this.turns.delete(userId);
    }
  }

  /** Append the daemon's frame (verbatim) to the turn's buffer (bounded). */
  private buffer(userId: string, routing: Routing, data?: string): void {
    let userTurns = this.turns.get(userId);
    if (!userTurns) {
      userTurns = new Map();
      this.turns.set(userId, userTurns);
    }
    let turn = userTurns.get(routing.requestId);
    if (!turn) {
      // New turn — enforce the per-user cap by evicting the oldest (insertion order).
      while (userTurns.size >= this.maxTurnsPerUser) {
        const oldest = userTurns.keys().next().value;
        if (oldest === undefined) break;
        userTurns.delete(oldest);
      }
      turn = { frames: [], bytes: 0, terminated: false, createdAt: this.now() };
      userTurns.set(routing.requestId, turn);
    }
    // Always retain the terminal frame (it carries the full answer); retain other
    // frames only while under the per-turn caps, so a long turn stays bounded. A
    // replay can then be missing some middle deltas but never the final answer.
    const store =
      routing.terminal ||
      (turn.frames.length < this.maxFramesPerTurn &&
        turn.bytes < this.maxBytesPerTurn);
    if (store && data !== undefined) {
      turn.frames.push(data);
      turn.bytes += data.length;
    }
    if (routing.terminal) turn.terminated = true;
  }

  private evict(userId: string, requestId: string): void {
    const userTurns = this.turns.get(userId);
    if (!userTurns) return;
    userTurns.delete(requestId);
    if (userTurns.size === 0) this.turns.delete(userId);
  }

  stats(): RoomStats {
    let phones = 0;
    let daemons = 0;
    let paired = 0;
    for (const r of this.rooms.values()) {
      if (r.phone) phones++;
      if (r.daemon) daemons++;
      if (r.phone && r.daemon) paired++;
    }
    return { users: this.rooms.size, phones, daemons, paired };
  }
}
