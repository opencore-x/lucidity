import { createHash, randomUUID } from 'node:crypto';
import { RELAY_CODE_CONTROLLER_MS, RELAY_CODE_CONTROLLER_TYPE, type ComputerRuntime, type RelayCodeControllerState } from '@lucidity/shared';
import type { PeerSocket, RoomRegistry } from './registry.js';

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
  sequence: number; holder?: PeerSocket; generation?: string; published: boolean; retired?: boolean;
};

export function matchesCodeControllerRuntime(runtime: ComputerRuntime | undefined, { protocol, version }: Pick<Binding, 'protocol' | 'version'>) {
  return runtime?.managedUpdates === 1 && runtime.protocol === protocol && runtime.appVersion === version;
}

/** One sequence per registered daemon socket. The phone never authors these frames. */
export class RelayCodeControllerPublisher {
  private readonly devices = new WeakMap<PeerSocket, Access>();
  private readonly links = new WeakMap<PeerSocket, Link>();

  constructor(private readonly rooms: RoomRegistry,
    private readonly ready: (accountId: string, binding: Binding, access: Access) => boolean,
    private readonly now = Date.now) {}

  registerAccess(socket: PeerSocket, access: Access) { this.devices.set(socket, access); }

  attach(accountId: string, socket: PeerSocket, binding: Binding) {
    if (this.rooms.peer(accountId, 'daemon') !== socket || this.links.has(socket)) return;
    this.links.set(socket, { ...binding, sequence: 0, published: false });
    this.publish(accountId, true);
  }

  detach(accountId: string, socket: PeerSocket) {
    const link = this.links.get(socket);
    if (!link || link.retired) return;
    if (this.rooms.peer(accountId, 'daemon') === socket) this.publish(accountId, true, true);
    // Keep the binding for this socket so a repeated probe cannot restart its sequence.
    link.retired = true;
  }

  runtimeChanged(accountId: string, socket: PeerSocket, runtime: ComputerRuntime) {
    const link = this.links.get(socket);
    if (link && !matchesCodeControllerRuntime(runtime, link)) this.detach(accountId, socket);
  }

  publish(accountId: string, renew = false, revoke = false) {
    const socket = this.rooms.peer(accountId, 'daemon');
    if (!socket || (socket.readyState !== undefined && socket.readyState !== 1)) return;
    const link = this.links.get(socket);
    if (!link || link.retired) return;
    const phone = this.rooms.peer(accountId, 'phone');
    const access = phone && (phone.readyState === undefined || phone.readyState === 1) ? this.devices.get(phone) : undefined;
    const holder = !revoke && access && this.ready(accountId, link, access) ? phone : undefined;
    if (!renew && link.published && link.holder === holder) return;
    if (holder !== link.holder) link.generation = holder && randomUUID();
    link.holder = holder;
    link.published = true;
    const frame: RelayCodeControllerState = {
      type: RELAY_CODE_CONTROLLER_TYPE, nonce: link.nonce, sequence: ++link.sequence,
      accountId, computerId: link.computerId, protocol: link.protocol,
      controller: holder && access && link.generation
        ? { deviceId: access.deviceId, generation: link.generation, expiresAt: this.now() + RELAY_CODE_CONTROLLER_MS }
        : null,
    };
    try { socket.send(JSON.stringify(frame)); }
    catch { socket.close(1011, 'Controller state unavailable'); }
  }
}
