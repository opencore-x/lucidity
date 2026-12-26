import { deviceEpoch, trackDevice } from './deviceSockets.js';
import type { UpgradeWebSocket, WSContext } from 'hono/ws';
import type { WebSocket } from 'ws';
import { DoctorRequestSchema, UpdateClientHelloSchema, UpdatePublishSchema, type UpdatePublish } from '@lucidity/shared';
import type { RoomAuthenticator } from './index.js';
import { computerStore, type ComputerStore } from './computers.js';
import { credentialEpoch, trackCredential, appEpoch, trackAppSocket } from './credentialSockets.js';
import { refuseSocket, relayLimits, type RelayLimits } from './limits.js';
import { computerSetupChanging, computerSetupEpoch } from './computerSetupGate.js';

type Socket = WSContext<WebSocket>;
type Phone = { socket: Socket; deviceId: string; releaseId?: string; doctor: boolean };
type Room = { supervisor?: Socket; doctorAvailable?: boolean; computerId?: string; status?: UpdatePublish; phones: Set<Phone> };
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
    doctorAvailable: peer.doctor ? !!room.supervisor && !!room.doctorAvailable : undefined,
    doctor: peer.doctor ? room.status?.doctor?.filter(entry => entry.deviceId === peer.deviceId && entry.releaseId === peer.releaseId) : undefined,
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
  try {
    const user = await getCurrentUser(context);
    const { devicePrincipal } = await import('../lib/devicePrincipal.js');
    const auth = devicePrincipal(context);
    if (context.req.query('role') === 'phone' && auth?.authKind === 'credential') {
      const { isComputerKey } = await import('../lib/computerHostAuth.js');
      if (await isComputerKey(user.id, auth.principal)) return null;
    }
    return { id: user.id, principal: auth?.principal };
  } catch { return null; }
};

/** Separate from the AI room: supervisor ownership and status survive child replacement. */
export function createUpdateHandler(upgrade: UpgradeWebSocket<WebSocket>, authenticate = authenticateDefault, computers: ComputerStore = computerStore,
  limits: RelayLimits = relayLimits) {
  return upgrade(async (context) => {
    const deviceGeneration = deviceEpoch();
    const key = context.req.header('Authorization')?.replace(/^Bearer /, '');
    const epoch = credentialEpoch(key), appKeyEpoch = appEpoch(key), deletionEpoch = accountEpoch;
    limits.admitNetwork(context);
    const user = await authenticate(context);
    const setupEpoch = user ? computerSetupEpoch(user.id) : 0;
    const role = context.req.query('role'), deviceId = context.req.query('device');
    if (user) limits.admitAccount(user.id, `updates:${role === 'supervisor' || role === 'phone' ? role : null}`);
    const doctor = context.req.query('doctor') === '1';
    const valid = user && deviceId && /^[a-zA-Z0-9._-]{1,128}$/.test(deviceId) && context.req.query('protocol') === '1' &&
      (role === 'supervisor' ? key?.startsWith('luc_') : role === 'phone' && (!key?.startsWith('luc_') || key.startsWith('luc_pc_')));
    let paired = false;
    if (valid && role === 'supervisor') {
      try {
        paired = (await computers.get(user.id))?.id === deviceId;
        if (paired && authenticate === authenticateDefault && user.principal && key) {
          const { assertComputerHost } = await import('../lib/computerHostAuth.js');
          await assertComputerHost(user.id, deviceId, { hash: user.principal, kind: key.startsWith('luc_pc_') ? 'credential' : 'api-key' });
        }
      } catch { paired = false; }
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
        if (deviceGeneration !== deviceEpoch() || !valid || (role === 'supervisor' &&
            (!paired || computerSetupChanging(user.id) || setupEpoch !== computerSetupEpoch(user.id))) || epoch !== credentialEpoch(key) || (role === 'phone' && appKeyEpoch !== appEpoch(key)) || deletionEpoch !== accountEpoch) {
          refuseSocket(socket, 4401, 'Update connection not authorized'); return;
        }
        room = rooms.get(user.id) ?? { phones: new Set() };
        if (role === 'phone' && room.phones.size >= 16) { socket.close(4429, 'Too many update connections'); return; }
        rooms.set(user.id, room);
        joined = socket;
        trackCredential(key, socket.raw);
        if (role === 'phone') trackAppSocket(key, socket.raw);
        trackDevice(user.principal, socket.raw);
        if (socket.raw) {
          const raw = socket.raw;
          live.set(raw, true);
          raw.on('pong', () => { if (live.has(raw)) live.set(raw, true); });
          raw.on('close', () => live.delete(raw));
        }
        if (role === 'supervisor') {
          const previous = room.supervisor;
          room.supervisor = socket; room.doctorAvailable = doctor; room.computerId = deviceId; delete room.status;
          previous?.close(4409, 'Updater reconnected');
          send(socket, { type: 'update_connected', protocol: 1, ...(doctor ? { accountId: user.id, computerId: deviceId } : {}) });
          for (const peer of room.phones) report(room, peer);
          push(room);
        } else {
          phone = { socket, deviceId, doctor }; room.phones.add(phone); push(room, phone);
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
            if (!parsed.success || parsed.data.doctor?.some(entry => entry.accountId !== user!.id || entry.computerId !== room!.computerId)) { socket.close(4400, 'Invalid updater status'); return; }
            room.status = parsed.data; push(room);
          } else {
            if (frame?.type === 'doctor_ensure') {
              if (computerSetupChanging(user!.id)) return;
              const request = DoctorRequestSchema.safeParse(frame);
              if (!doctor || !request.success || !phone!.releaseId || request.data.computerId !== room.computerId) {
                socket.close(4400, 'Invalid repair request'); return;
              }
              if (room.supervisor && room.doctorAvailable) send(room.supervisor, { ...request.data, accountId: user!.id,
                deviceId: phone!.deviceId, releaseId: phone!.releaseId });
              return;
            }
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
export function disconnectUpdateSupervisor(userId: string) {
  const room = rooms.get(userId);
  if (!room) return;
  const supervisor = room.supervisor;
  delete room.supervisor;
  delete room.status;
  delete room.computerId;
  delete room.doctorAvailable;
  supervisor?.close(4401, 'Computer disconnected');
  if (room.phones.size) push(room);
  else rooms.delete(userId);
}
export function updateSupervisorBusy(userId: string): boolean {
  const room = rooms.get(userId);
  return room?.supervisor?.readyState === 1 && ['waiting_for_work', 'restarting', 'verifying'].includes(room.status?.status.phase ?? '');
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

/** Whether a compatibility verdict is still on its way: the supervisor is away or has not reported
 * this device yet, or the computer is in the middle of updating. All of these clear by themselves. */
export function hostReadUpdatePending(userId: string, computerId: string, deviceId: string, releaseId: string,
  protocol: number): boolean {
  const state = updateWorkState(userId, computerId, deviceId, releaseId, protocol);
  return state === 'checking' || (state === 'update_computer' && updateSupervisorBusy(userId));
}

/** Enrollment needs a compatibility verdict for the version the live daemon reports. */
export function hostReadUpdateReady(userId: string, computerId: string, deviceId: string, releaseId: string,
  version: string, protocol: number): boolean {
  return rooms.get(userId)?.status?.status.installedVersion === version &&
    updateWorkState(userId, computerId, deviceId, releaseId, protocol) === 'ready';
}
