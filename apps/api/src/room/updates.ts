import type { UpgradeWebSocket, WSContext } from 'hono/ws';
import type { WebSocket } from 'ws';
import { UpdateClientHelloSchema, UpdatePublishSchema, type UpdatePublish } from '@lucidity/shared';
import type { RoomAuthenticator } from './index.js';
import { computerStore, type ComputerStore } from './computers.js';
import { credentialEpoch, trackCredential } from './credentialSockets.js';

type Socket = WSContext<WebSocket>;
type Phone = { socket: Socket; deviceId: string; releaseId?: string };
type Room = { supervisor?: Socket; computerId?: string; status?: UpdatePublish; phones: Set<Phone> };
const rooms = new Map<string, Room>();
const live = new Map<WebSocket, boolean>();
let accountEpoch = 0;

function send(socket: Socket, frame: unknown) {
  if ((socket.raw?.bufferedAmount ?? 0) > 1024 * 1024) { socket.close(1013, 'Reconnect for current status'); return; }
  try { socket.send(JSON.stringify(frame)); } catch { /* Closing socket. */ }
}
function push(room: Room, phone?: Phone) {
  for (const peer of phone ? [phone] : room.phones) send(peer.socket, {
    type: 'update_state', protocol: 1, connected: Boolean(room.supervisor),
    computerId: room.computerId ?? null, status: room.status?.status ?? null,
    device: room.status?.devices.find((device) => device.deviceId === peer.deviceId && device.releaseId === peer.releaseId) ?? null,
  });
}
function report(room: Room, phone: Phone) {
  if (room.supervisor && phone.releaseId) send(room.supervisor, {
    type: 'update_client', protocol: 1, deviceId: phone.deviceId, releaseId: phone.releaseId,
  });
}

const authenticateDefault: RoomAuthenticator = async (context) => {
  const { getCurrentUser } = await import('../lib/auth.js');
  try { return { id: (await getCurrentUser(context)).id }; } catch { return null; }
};

/** Separate from the AI room: supervisor ownership and status survive child replacement. */
export function createUpdateHandler(upgrade: UpgradeWebSocket<WebSocket>, authenticate = authenticateDefault, computers: ComputerStore = computerStore) {
  return upgrade(async (context) => {
    const epoch = credentialEpoch(), deletionEpoch = accountEpoch;
    const user = await authenticate(context);
    const key = context.req.header('Authorization')?.replace(/^Bearer /, '');
    const role = context.req.query('role'), deviceId = context.req.query('device');
    const valid = user && deviceId && /^[a-zA-Z0-9._-]{1,128}$/.test(deviceId) && context.req.query('protocol') === '1' &&
      (role === 'supervisor' ? key?.startsWith('luc_') : role === 'phone' && (!key?.startsWith('luc_') || key.startsWith('luc_pc_')));
    let paired = false;
    if (valid && role === 'supervisor') {
      try { paired = (await computers.get(user.id))?.id === deviceId; } catch { /* Fail closed. */ }
    }
    let room: Room | undefined, joined: Socket | undefined, phone: Phone | undefined;
    const leave = () => {
      if (!room || !joined || !user) return;
      if (room.supervisor === joined) { delete room.supervisor; delete room.status; push(room); }
      if (phone) room.phones.delete(phone);
      if (!room.supervisor && !room.phones.size && rooms.get(user.id) === room) rooms.delete(user.id);
      joined = undefined;
    };
    return {
      onOpen(_event, socket) {
        if (!valid || (role === 'supervisor' && !paired) || epoch !== credentialEpoch() || deletionEpoch !== accountEpoch) {
          socket.close(4401, 'Update connection not authorized'); return;
        }
        room = rooms.get(user.id) ?? { phones: new Set() };
        if (role === 'phone' && room.phones.size >= 16) { socket.close(4429, 'Too many update connections'); return; }
        rooms.set(user.id, room);
        joined = socket;
        trackCredential(key, socket.raw);
        if (socket.raw) {
          const raw = socket.raw;
          live.set(raw, true);
          raw.on('pong', () => { if (live.has(raw)) live.set(raw, true); });
          raw.on('close', () => live.delete(raw));
        }
        if (role === 'supervisor') {
          const previous = room.supervisor;
          room.supervisor = socket; room.computerId = deviceId; delete room.status;
          previous?.close(4409, 'Updater reconnected');
          send(socket, { type: 'update_connected', protocol: 1 });
          for (const peer of room.phones) report(room, peer);
          push(room);
        } else {
          phone = { socket, deviceId }; room.phones.add(phone); push(room, phone);
        }
      },
      onMessage(event, socket) {
        if (socket.readyState !== 1) return;
        if (!room || !joined || (role === 'supervisor' ? room.supervisor !== socket : !phone || !room.phones.has(phone))) return;
        const data = event.data as string | ArrayBuffer | Uint8Array;
        if ((typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength) > 128 * 1024) {
          socket.close(4400, 'Update frame too large'); return;
        }
        try {
          const frame = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
          if (frame?.t === 'ka') { send(socket, { t: 'kb' }); return; }
          if (role === 'supervisor') {
            const parsed = UpdatePublishSchema.safeParse(frame);
            if (!parsed.success) { socket.close(4400, 'Invalid updater status'); return; }
            room.status = parsed.data; push(room);
          } else {
            const parsed = UpdateClientHelloSchema.safeParse(frame);
            if (!parsed.success || (phone!.releaseId && phone!.releaseId !== parsed.data.releaseId)) {
              socket.close(4400, 'Invalid device release'); return;
            }
            if (!phone!.releaseId) { phone!.releaseId = parsed.data.releaseId; report(room, phone!); }
            push(room, phone);
          }
        } catch { socket.close(4400, 'Invalid update frame'); }
      },
      onClose: leave,
      onError: leave,
    };
  });
}

export function closeUpdateAccountConnections(userId: string) {
  accountEpoch++;
  const room = rooms.get(userId);
  if (!room) return;
  rooms.delete(userId);
  room.supervisor?.close(4401, 'Account disconnected');
  for (const phone of room.phones) phone.socket.close(4401, 'Account disconnected');
  delete room.supervisor; delete room.status; room.phones.clear();
}
export function closeUpdateConnections(force: boolean) {
  for (const socket of live.keys()) { if (force) socket.terminate(); else socket.close(1012, 'Service restarting'); }
}
export function sweepUpdateConnections() {
  for (const [socket, alive] of live) {
    if (!alive) { socket.terminate(); live.delete(socket); continue; }
    live.set(socket, false);
    try { socket.ping(); } catch { socket.terminate(); live.delete(socket); }
  }
}

/** Only a live supervisor's verdict for this exact device/build may admit new AI work. */
export function updateWorkState(userId: string, computerId: string | undefined, deviceId: string | undefined,
  releaseId: string | undefined, protocol: number): 'ready' | 'update_app' | 'update_computer' | 'checking' {
  const room = rooms.get(userId);
  if (!computerId || room?.computerId !== computerId || room.supervisor?.readyState !== 1 || !room.status) return 'checking';
  if (!releaseId || !deviceId) return 'update_app';
  const device = room.status.devices.find((entry) => entry.deviceId === deviceId && entry.releaseId === releaseId);
  if (!device || device.state === 'unknown_release') return 'checking';
  if (device.state !== 'ready') return device.state;
  if (device.protocol !== protocol) return 'update_app';
  if (['waiting_for_work', 'restarting', 'verifying'].includes(room.status.status.phase)) return 'update_computer';
  return 'ready';
}
