import { createHash, randomUUID } from 'node:crypto';
import { RELAY_CODE_CONTROLLER_MS, RELAY_CODE_CONTROLLER_TYPE, type ComputerRuntime, type RelayCodeControllerState } from '@lucidity/shared';
import type { PeerSocket, RoomRegistry } from './registry.js';
import { onDeviceDisconnected } from './deviceSockets.js';

/** How long a holder whose link was lost is still named. A reconnect takes well under a minute
 * (the heartbeat reaps a dead socket in 15 s and clients back off to about 30 s), so this rides
 * over several in a row. It stays short because a sign-out made while the device was offline
 * never reaches the relay, and this is the longest such a device keeps direct control. */
export const DROPPED_CONTROLLER_MS = 5 * 60_000;
/** The close code of a socket that ended without a goodbye, as a lost network or a reaped one does. */
const LOST_LINK = 1006;

type DeviceRegistration = {
  principal: string; authKind: string; role: string; installationId: string;
  installationGroupId: string | null; installationProofHash: string | null; revokedAt: Date | null;
};

/** The installation ID is only a lookup hint. Use the server-issued group ID after proving
 * possession of the installation registered to this authenticated session. */
export function verifiedRoomDevice(row: DeviceRegistration, principal: string, role: 'access' | 'computer',
  installationId: string, proof?: string) {
  if (row.principal !== principal || row.authKind === 'api-key' || row.role !== role || row.revokedAt ||
      row.installationId !== installationId || !row.installationGroupId || !proof ||
      row.installationProofHash !== createHash('sha256').update(proof).digest('hex')) return;
  return row.installationGroupId;
}

type Access = { deviceId: string; installationId: string; releaseId?: string };
type Binding = Pick<RelayCodeControllerState, 'nonce' | 'computerId' | 'protocol'> & { version: string };
type Link = Binding & {
  sequence: number; holder?: PeerSocket | Named; generation?: string; published: boolean; retired?: boolean;
};
/** The last holder the computer was told about, kept per account across both ends' sockets. */
type Named = Pick<Binding, 'computerId' | 'protocol' | 'version'> & {
  socket?: PeerSocket; access: Access; principal?: string; generation: string; droppedUntil?: number;
};

export function matchesCodeControllerRuntime(runtime: ComputerRuntime | undefined, { protocol, version }: Pick<Binding, 'protocol' | 'version'>) {
  return runtime?.managedUpdates === 1 && runtime.protocol === protocol && runtime.appVersion === version;
}

/** One sequence per registered daemon socket. The phone never authors these frames. */
export class RelayCodeControllerPublisher {
  private readonly devices = new WeakMap<PeerSocket, Access>();
  private readonly links = new WeakMap<PeerSocket, Link>();
  private readonly named = new Map<string, Named>();
  /** Sign-ins that were removed. A socket can still read as open for a moment after that. */
  private readonly removed = new Set<string>();

  constructor(private readonly rooms: RoomRegistry,
    private readonly ready: (accountId: string, binding: Binding, access: Access) => boolean,
    private readonly now = Date.now) {
    // Removing a device or signing it out ends its control, connected or not.
    onDeviceDisconnected(principal => {
      this.removed.add(principal);
      for (const [accountId, named] of this.named) if (named.principal === principal) {
        this.forget(accountId);
        this.publish(accountId);
      }
    });
  }

  registerAccess(socket: PeerSocket, access: Access) { this.devices.set(socket, access); }

  attach(accountId: string, socket: PeerSocket, binding: Binding) {
    if (this.rooms.peer(accountId, 'daemon') !== socket || this.links.has(socket)) return;
    this.links.set(socket, { ...binding, sequence: 0, published: false });
    this.publish(accountId, true);
  }

  /** A phone-side socket closed. Call before publishing what is left. */
  dropped(accountId: string, socket: PeerSocket, code: number) {
    const named = this.named.get(accountId);
    if (!named) return;
    if (named.socket !== socket) {
      // The dropped holder came back to watch, and has now said goodbye.
      if (code !== LOST_LINK && named.droppedUntil && this.devices.get(socket)?.installationId === named.access.installationId)
        this.forget(accountId);
      return;
    }
    if (code !== LOST_LINK) return this.forget(accountId);
    named.socket = undefined;
    named.droppedUntil = this.now() + DROPPED_CONTROLLER_MS;
  }

  /** Unpairing, a deleted account or a changed computer ends control for good. */
  forget(accountId: string) { this.named.delete(accountId); }

  detach(accountId: string, socket: PeerSocket) {
    const link = this.links.get(socket);
    if (!link || link.retired) return;
    this.forget(accountId);
    if (this.rooms.peer(accountId, 'daemon') === socket) this.publish(accountId, true, true);
    // Keep the binding for this socket so a repeated probe cannot restart its sequence.
    link.retired = true;
  }

  runtimeChanged(accountId: string, socket: PeerSocket, runtime: ComputerRuntime) {
    const link = this.links.get(socket);
    if (link && !matchesCodeControllerRuntime(runtime, link)) this.detach(accountId, socket);
  }

  publish(accountId: string, renew = false, revoke = false) {
    const phone = this.rooms.peer(accountId, 'phone');
    const open = !!phone && (phone.readyState === undefined || phone.readyState === 1);
    const principal = this.rooms.controllerPrincipal(accountId);
    const access = open && !(principal && this.removed.has(principal)) ? this.devices.get(phone) : undefined;
    let named = this.named.get(accountId);
    // Its close has not arrived yet, so it is not known whether this is a goodbye.
    if (phone && !open && named?.socket === phone && !revoke) return;
    // Another device in the slot, or a holder that left, ends the memory of it. This runs
    // whether or not the computer is there to hear, so a takeover during its outage counts.
    if (named && (revoke || (phone
      ? access?.installationId !== named.access.installationId
      : !(named.droppedUntil && named.droppedUntil > this.now())))) {
      this.forget(accountId);
      named = undefined;
    }
    const socket = this.rooms.peer(accountId, 'daemon');
    if (!socket || (socket.readyState !== undefined && socket.readyState !== 1)) return;
    const link = this.links.get(socket);
    if (!link || link.retired) return;
    if (named && (named.computerId !== link.computerId || named.protocol !== link.protocol || named.version !== link.version)) {
      this.forget(accountId);
      named = undefined;
    }
    const live = !revoke && access && this.ready(accountId, link, access) ? phone : undefined;
    const kept = !revoke && !phone && named && this.ready(accountId, link, named.access) ? named : undefined;
    const holder = live ?? kept;
    if (!renew && link.published && link.holder === holder) return;
    // The same sign-in on the same installation and release: control never moved.
    const same = !!(live && named && access && named.principal === principal && named.access.deviceId === access.deviceId &&
      named.access.releaseId === access.releaseId);
    if (holder !== link.holder) link.generation = same ? named!.generation : kept ? kept.generation : holder && randomUUID();
    link.holder = holder;
    link.published = true;
    const deviceId = live ? access!.deviceId : kept?.access.deviceId;
    if (live) this.named.set(accountId, { computerId: link.computerId, protocol: link.protocol, version: link.version,
      socket: live, access: access!, principal, generation: link.generation! });
    const frame: RelayCodeControllerState = {
      type: RELAY_CODE_CONTROLLER_TYPE, nonce: link.nonce, sequence: ++link.sequence,
      accountId, computerId: link.computerId, protocol: link.protocol,
      controller: deviceId && link.generation
        ? { deviceId, generation: link.generation, expiresAt: this.now() + RELAY_CODE_CONTROLLER_MS }
        : null,
    };
    try { socket.send(JSON.stringify(frame)); }
    catch { socket.close(1011, 'Controller state unavailable'); }
  }
}
