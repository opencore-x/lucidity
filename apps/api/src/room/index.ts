import { createCodeTurnTrace, isOrdinaryCodeTraceRequest } from '@lucidity/shared';
import { deviceEpoch, trackDevice } from './deviceSockets.js';
import { codingActivityRelay } from '../liveActivities/service.js';
import { ComputerAlerts } from './computerAlerts.js';
import { CodingProgressAlerts } from './codingProgressAlerts.js';
import type { Context } from 'hono';
import type { WSContext, UpgradeWebSocket } from 'hono/ws';
import type { WebSocket as NodeWebSocket } from 'ws';
import { RoomRegistry, type Role, type RoomStats } from './registry.js';
import { observerMaySend } from './observerRequests.js';
import {
  ComputerHelloSchema,
  DeviceActivitySchema,
  HarnessRequestSchema,
  ControlDeviceProfileSchema,
  CodingActivitySnapshotSchema,
  DaemonUpdateProbeSchema,
  describeRelayCapabilities,
  type Computer,
  type ComputerRuntime,
} from '@lucidity/shared';
import { computerStore, type ComputerStore } from './computers.js';
import { trackCredential, credentialEpoch, trackAppSocket, appEpoch, disconnectAppSockets } from './credentialSockets.js';
import { CaptureBridge } from './captureBridge.js';
import { refuseSocket, relayLimits, type RelayLimits } from './limits.js';
import { closeUpdateAccountConnections, closeUpdateConnections, hostReadUpdateReady, sweepUpdateConnections, updateWorkState } from './updates.js';
import { computerSetupChanging, computerSetupEpoch, observeComputerSetup } from './computerSetupGate.js';
import { isAppError } from '../lib/errors.js';
import type { HostPrincipal } from '../lib/computerHostAuth.js';
import { matchesCodeControllerRuntime, RelayCodeControllerPublisher, verifiedRoomDevice } from './codeController.js';
import { COMPUTER_PROTOCOL, RELAY_CODE_CONTROLLER_TYPE } from '@lucidity/shared';

function registrationRefusal(error: unknown): [number, string] {
  if (isAppError(error) && (error.statusCode === 401 || error.statusCode === 403))
    return [4401, 'Computer access expired. Sign in and reconnect this computer.'];
  if (isAppError(error) && error.code === 'DEVICE_LIMIT')
    return [1011, 'Device limit reached. Remove an unused device and retry.'];
  return [1011, 'Computer registration failed. Retry when the service is available.'];
}

// LUCI-622: freeze the pre-0.16 set so new flags, even when prepended,
// cannot evict a feature used by a supported desktop or mobile build.
const legacyFeatures = new Set([
  'ask', 'file-upload', 'image-uploads', 'chat-attachments', 'video-upload', 'project-plan', 'day-plan',
  'briefing', 'journal', 'repos', 'prs', 'pull', 'cancel', 'turn-queue', 'ask-models', 'queue-control',
  'queue-draft', 'queue-status', 'queue-pause', 'queue-batch', 'repository-requests',
  'repository-request-images', 'durable-delivery', 'provider-handoff', 'provider-fallback',
  'model-loadouts', 'incident', 'voice-diag', 'transcribe', 'voice-capture', 'voice-capture-status',
  'models', 'provider-accounts', 'usage', 'commands', 'mcp-status', 'permission', 'steer',
  'steer-images', 'steer-unavailable-receipt', 'code', 'file-attachments', 'pasted-text-previews',
  'coding-activity', 'progress-check', 'message-replies', 'workspaces', 'checkout-history',
  'repo-settings', 'worktree-delete', 'workspace-models', 'workspace-io', 'workspace-folders',
  'image-preview', 'shell-commands', 'shell-receipts', 'recall', 'clone', 'clone-repository',
  'attention', 'getConfig', 'getAutomations', 'automation', 'setConfig',
]);

function legacyRuntime(runtime: ComputerRuntime): ComputerRuntime {
  if (runtime.features.length <= 64) return runtime;
  return { ...runtime, features: runtime.features.filter(feature => legacyFeatures.has(feature)) };
}

/**
 * Resolves a handshake to a userId (or null to reject). The default uses the
 * shared `getCurrentUser` (daemon `luc_` key or phone Clerk JWT); tests inject a
 * stub so the real WS wiring can be exercised without a DB/Clerk.
 */
export type RoomAuthenticator = (c: Context) => Promise<{
  id: string; principal?: string; verifiedCodeDevice?: string; verifiedCodeHost?: string;
} | null>;

const propagateCodeController = () => process.env.LUCIDITY_RELAY_CODE_CONTROLLER === '1';

const defaultAuthenticate: RoomAuthenticator = async (c) => {
  // Lazy-imported so this module (and tests that stub auth) stay importable
  // without DATABASE_URL — the DB client only initializes when really used.
  const { getCurrentUser } = await import('../lib/auth.js');
  try {
    const user = await getCurrentUser(c);
    const { devicePrincipal } = await import('../lib/devicePrincipal.js');
    const auth = devicePrincipal(c);
    if (c.req.query('role') === 'phone' && auth?.authKind === 'api-key') return null;
    if (c.req.query('role') !== 'daemon' && auth?.authKind === 'credential') {
      const { isComputerKey } = await import('../lib/computerHostAuth.js');
      if (await isComputerKey(user.id, auth.principal)) return null;
    }
    let verifiedCodeDevice: string | undefined, verifiedCodeHost: string | undefined;
    if (auth && c.req.query('role') !== 'daemon') {
      const { registerDevice, deviceRegistrationProofs } = await import('../lib/accountDevices.js');
      const profile = ControlDeviceProfileSchema.safeParse({ name: c.req.query('deviceName'), kind: c.req.query('deviceKind') });
      const installationId = c.req.query('device');
      if (installationId && installationId.length <= 128 && profile.success) {
        const proofs = deviceRegistrationProofs(c);
        const row = await registerDevice(user.id, auth, { installationId, ...profile.data, appVersion: c.req.query('release')?.slice(0,120) }, 'access', proofs);
        if (propagateCodeController()) verifiedCodeDevice = verifiedRoomDevice(row, auth.principal, 'access', installationId, proofs.installation);
      }
    } else if (auth?.authKind === 'credential' && c.req.query('codeController') === '1' && propagateCodeController()) {
      try {
        const { boundComputer, readComputerRecord } = await import('../lib/computerHostAuth.js');
        const paired = await boundComputer(await readComputerRecord(user.id));
        if (paired?.setupManaged && paired.keyHash === auth.principal && paired.id === c.req.query('device')) {
          const { deviceRegistrationProofs } = await import('../lib/accountDevices.js');
          const { db } = await import('../lib/db.js');
          const { accountDevices, and, eq } = await import('@lucidity/db');
          const [row] = await db.select().from(accountDevices)
            .where(and(eq(accountDevices.userId, user.id), eq(accountDevices.principal, auth.principal)));
          if (row && verifiedRoomDevice(row, auth.principal, 'computer', paired.id, deviceRegistrationProofs(c).installation))
            verifiedCodeHost = paired.id;
        }
      } catch { /* An unavailable identity cannot authorize a controller observation. */ }
    }
    return { id: user.id, principal: auth?.principal, verifiedCodeDevice, verifiedCodeHost };
  } catch {
    return null;
  }
};

/**
 * The hosted room/relay (#255): one WebSocket endpoint both the phone and the
 * daemon dial OUT to. It bridges them by userId without interpreting message
 * content. Frames are readable JSON, not end-to-end encrypted; forwarding them
 * unchanged does not prevent server access. Co-located on the existing Hono/Render
 * API per the #267 spike (Option A: single Node `ws`, in-memory, single-instance).
 *
 *   phone (Clerk JWT) ─┐                       ┌─ daemon (luc_ key)
 *                      └─▶  /api/room  (this)  ◀┘
 */

const registry = new RoomRegistry();
// What this relay accepts, sent with presence so an app newer than the relay can tell what will work.
const relayCapabilities = describeRelayCapabilities();
let refreshPresence: ((userId: string) => Promise<void>) | undefined;
export const refreshDevicePresence = async (userId: string) => { await refreshPresence?.(userId); };
let liveComputerIdentity: ((userId: string) => string | undefined) | undefined;
export let hostReadRuntime: ((userId: string, computerId: string) => ComputerRuntime | undefined) | undefined;
let removeLiveComputer: ((userId: string) => void) | undefined;
let forgetCodeController: ((userId: string) => void) | undefined;
export const disconnectRoomComputer = (userId: string) => removeLiveComputer?.(userId);
export const liveComputerSetupState = (userId: string) => ({
  computerId: liveComputerIdentity?.(userId),
  activeWork: registry.computerHasActiveTurns(userId) ||
    ((codingActivityRelay.current(userId)?.state.running ?? 0) > 0 && registry.presence(userId).daemonConnected),
});
export const accountControlPrincipal = (userId: string) => registry.controllerPrincipal(userId);
const codingAlerts = new CodingProgressAlerts(async (alert) => {
  const { sendCodingProgressPush } = await import('../lib/codingProgressPush.js');
  await sendCodingProgressPush(alert);
});
const computerWarnings = new ComputerAlerts(async (warning) => {
  const { sendComputerWarningPush } = await import('../lib/codingProgressPush.js');
  await sendComputerWarningPush(warning);
});
let accountEpoch = 0;
export function closeAccountConnections(userId: string): void {
  accountEpoch++;
  closeUpdateAccountConnections(userId);
  forgetCodeController?.(userId);
  registry.forgetAccount(userId);
  codingActivityRelay.forget(userId);
}
export const captureBridge = new CaptureBridge(registry);

// Render imposes no idle WS timeout, but app-level ping/pong is still required to
// reap half-open sockets. We track each peer's raw `ws` socket for the sweep.
const liveSockets = new Set<NodeWebSocket>();

/** HTTP server.close() does not close upgraded WebSocket connections. */
export function closeRoomConnections(force = false): void {
  closeUpdateConnections(force);
  for (const socket of liveSockets) {
    if (force) socket.terminate();
    else socket.close(1012, 'Service restarting');
  }
}

// 15s so a half-open daemon socket (network dropped without a close) is reaped and
// removed from the registry quickly — after which a phone request fast-fails
// instead of being delivered to a dead socket and timing out.
const DEFAULT_HEARTBEAT_MS = 15_000;

interface Aliveable {
  isAlive?: boolean;
}

function trackForHeartbeat(raw: NodeWebSocket | undefined): void {
  if (!raw) return;
  (raw as Aliveable).isAlive = true;
  raw.on('pong', () => {
    (raw as Aliveable).isAlive = true;
  });
  raw.on('close', () => liveSockets.delete(raw));
  liveSockets.add(raw);
}

function roleFromQuery(value: string | undefined): Role | null {
  return value === 'phone' || value === 'daemon' ? value : null;
}

/**
 * True for the phone's `{"t":"ka"}` keepalive control frame. Cheap-guarded before a full
 * parse; like the routing envelope this reads only the control envelope. This is not
 * an encryption boundary. The phone can't observe protocol-level pongs, so we echo an app-level
 * one (`{"t":"kb"}`) to give it proof the socket is really alive.
 */
function isKeepalive(data: string | ArrayBuffer | Uint8Array): boolean {
  if (
    typeof data !== 'string' ||
    data.length > 24 ||
    data.indexOf('"ka"') === -1
  )
    return false;
  try {
    return (JSON.parse(data) as { t?: unknown }).t === 'ka';
  } catch {
    return false;
  }
}

const relayCodeTrace = createCodeTurnTrace('relay', process.env.LUCIDITY_CODE_TURN_TRACE === '1');

/**
 * Peek ONLY at the envelope `id` of a phone request so an undeliverable message
 * can be answered with a correlated error. Content (prompt/reply) is never read —
 * E2E opacity holds; this reads just the correlation id, like a routing header.
 */
function requestRouting(
  data: string | ArrayBuffer | Uint8Array,
): { requestId: string; pull: boolean } | null {
  if (typeof data !== 'string') return null;
  try {
    const obj = JSON.parse(data) as {
      id?: unknown;
      kind?: unknown;
      targetId?: unknown;
    };
    const pull = obj.kind === 'pull';
    const id = pull ? obj.targetId : obj.id;
    return typeof id === 'string' ? { requestId: id, pull } : null;
  } catch {
    return null;
  }
}

/** Push the current daemon presence to a user's phone, if one is connected. Called
 *  when the phone joins (so it learns immediately) and whenever the daemon
 *  joins/leaves (so the phone updates live). Server-originated — not forwarded. */

/**
 * Build the `/api/room` handler. Authentication runs at the handshake (before the
 * peer is bridged): the daemon presents `Authorization: Bearer luc_…`, the phone
 * a Clerk JWT — both resolved by the shared `getCurrentUser`. An unauthenticated
 * or mis-roled socket is closed and never joins a room (#270 hardens this further).
 */
export function createRoomHandler(
  upgradeWebSocket: UpgradeWebSocket<NodeWebSocket>,
  authenticate: RoomAuthenticator = defaultAuthenticate,
  computers: ComputerStore = computerStore,
  progressAlerts: Pick<CodingProgressAlerts, 'receive'> = codingAlerts,
  computerAlerts: Pick<ComputerAlerts, 'receive'> = computerWarnings,
  limits: RelayLimits = relayLimits,
  codeTrace = relayCodeTrace,
  codeControl = { enabled: propagateCodeController(), ready: hostReadUpdateReady },
) {
  // Runtime health is live only. Durable computer identity belongs to the authenticated account.
  const runtimes = new Map<string, ComputerRuntime>();
  const runtimeComputers = new Map<string, string>();
  const canRoute = (userId: string, computerId: unknown) =>
    typeof computerId === 'string' && computerId === runtimeComputers.get(userId) &&
    !!registry.peer(userId, 'daemon') && !computerSetupChanging(userId);
  const codeControllers = codeControl.enabled ? new RelayCodeControllerPublisher(registry,
    (id, binding, access) => canRoute(id, binding.computerId) && matchesCodeControllerRuntime(runtimes.get(id), binding) &&
      !!access.releaseId && codeControl.ready(id, binding.computerId, access.installationId, access.releaseId, binding.version, binding.protocol)) : undefined;
  forgetCodeController = userId => codeControllers?.forget(userId);
  const expanded = new WeakSet<object>();
  const presenceReads = new Map<string, symbol>();
  const pushPresence = async (userId: string) => {
    if (!registry.phones(userId).length || computerSetupChanging(userId)) return;
    const read = Symbol();
    presenceReads.set(userId, read);
    let computer: Computer | null | undefined;
    try {
      computer = await computers.get(userId);
    } catch {
      /* unknown, never "unpaired" */
    }
    let savedDevices: Array<{ id: string; name: string; kind: string; connected: boolean }> | undefined;
    if (authenticate === defaultAuthenticate) {
      try {
        const { db } = await import('../lib/db.js');
        const { accountDevices, computers: pairings, eq } = await import('@lucidity/db');
        const { deviceConnected } = await import('./deviceSockets.js');
        const [rows, [pairing]] = await Promise.all([
          db.select().from(accountDevices).where(eq(accountDevices.userId, userId)),
          db.select({ keyHash: pairings.keyHash }).from(pairings).where(eq(pairings.userId, userId)),
        ]);
        const active = rows.filter(row => !row.revokedAt).sort((a, b) => a.lastSeenAt.getTime() - b.lastSeenAt.getTime());
        const isHost = (row: typeof rows[number]) => row.role === 'computer' && row.installationId === computer?.id &&
          (!pairing?.keyHash || row.principal === pairing.keyHash);
        const hosts = active.filter(isHost);
        const host = hosts.find(row => deviceConnected(row.principal)) ?? hosts.at(-1);
        if (host && computer) computer = { ...computer, name: host.name };
        // Several sign-ins can share an installation. Prefer the connected sign-in,
        // then the most recently seen one, instead of depending on database row order.
        const access = new Map<string, { id: string; name: string; kind: string; connected: boolean }>();
        for (const row of active.filter(row => row.role === 'access')) {
          const connected = deviceConnected(row.principal);
          if (!access.get(row.installationId)?.connected || connected)
            access.set(row.installationId, { id: row.installationId, name: row.name, kind: row.kind, connected });
        }
        savedDevices = [...access.values()];
      } catch { /* Preserve live presence when the saved roster cannot be read. */ }
    }
    const phones = registry.phones(userId);
    if (presenceReads.get(userId) !== read) return;
    presenceReads.delete(userId);
    if (!phones.length || computerSetupChanging(userId)) return;
    const { daemonConnected, machine } = registry.presence(userId);
    const runtime = daemonConnected ? runtimes.get(userId) : undefined;
    const legacy = runtime ? legacyRuntime(runtime) : null;
    for (const phone of phones) {
      try {
        phone.send(
          JSON.stringify({
            type: 'presence',
            daemonConnected,
            machine,
            readOnly: registry.readOnly(userId, phone),
            ...registry.controlPresence(userId, phone),
            ...(savedDevices ? { devices: [...new Map([...registry.controlPresence(userId, phone).devices, ...savedDevices].map(device => [device.id, device])).values()].slice(0, 32) } : {}),
            computer,
            runtime: expanded.has(phone) ? runtime ?? null : legacy,
            relay: relayCapabilities,
            guardedCodeSend: 1,
            guardedFileUpload: 1,
          }),
        );
      } catch {
        /* closed */
      }
    }
  };
  if (authenticate === defaultAuthenticate) {
    refreshPresence = pushPresence;
    hostReadRuntime = (userId, computerId) => canRoute(userId, computerId) ? runtimes.get(userId) : undefined;
    liveComputerIdentity = userId => registry.presence(userId).daemonConnected
      ? runtimeComputers.get(userId) ?? registry.device(userId, 'daemon') ?? 'legacy' : undefined;
    removeLiveComputer = userId => {
      const current = registry.peer(userId, 'daemon');
      if (current) codeControllers?.detach(userId, current);
      codeControllers?.forget(userId);
      const daemon = registry.detachComputer(userId);
      if (daemon) codingActivityRelay.disconnect(userId, daemon);
      runtimes.delete(userId);
      runtimeComputers.delete(userId);
    };
  }
  return upgradeWebSocket(async (c) => {
    const deviceGeneration = deviceEpoch();
    const credential = c.req.header('Authorization')?.slice(7);
    const epoch = credentialEpoch(credential), appKeyEpoch = appEpoch(credential);
    const deletionEpoch = accountEpoch;
    limits.admitNetwork(c);
    const user = await authenticate(c);
    const userId = user?.id ?? null; // null → closed in onOpen with a policy code
    const setupEpoch = userId ? computerSetupEpoch(userId) : 0;
    const role = roleFromQuery(c.req.query('role'));
    if (userId) limits.admitAccount(userId, `room:${role}`);
    // The daemon advertises its machine name (e.g. "Mac Mini") so the phone's
    // presence UI can name it. Read at the handshake, like `role`.
    const machine = c.req.query('machine');
    // Which device this is, and whether it's claiming the room from another one (#221).
    // The phone sends a stable per-install id; `takeover` is its "Use here" button.
    const deviceId = c.req.query('device')?.slice(0, 128);
    const profile = ControlDeviceProfileSchema.safeParse({ name: c.req.query('deviceName'), kind: c.req.query('deviceKind'), localComputerId: c.req.query('localComputerId') });
    const releaseId = c.req.query('release');
    const takeover = c.req.query('takeover') === '1';
    const observeOnly = c.req.query('observe') === '1';
    const explicitControl = c.req.query('control') === 'explicit';
    const routed = c.req.query('registration') === 'routed';
    const automaticControl = c.req.query('control') === 'automatic';

    // Captured so a late close from a superseded connection can't evict the live one.
    let joined: WSContext<NodeWebSocket> | null = null;
    let stopObservingSetup: (() => void) | undefined;
    let latestHelloRuntime: ComputerRuntime | undefined;
    let identity = {
      id: deviceId?.slice(0, 128) || 'legacy',
      name: machine?.trim().slice(0, 120) || 'Your computer',
    };
    let host: HostPrincipal | undefined;
    let hostRefusal: [number, string] | undefined = authenticate === defaultAuthenticate && role === 'daemon'
      ? [4401, 'Computer connection not authorized'] : undefined;
    if (userId && role === 'daemon' && authenticate === defaultAuthenticate && user?.principal) {
      const key = c.req.header('Authorization')?.slice(7);
      if (key?.startsWith('luc_')) {
        host = { hash: user.principal, kind: key.startsWith('luc_pc_') ? 'credential' : 'api-key' };
        try {
          const { assertComputerHost } = await import('../lib/computerHostAuth.js');
          await assertComputerHost(userId, identity.id, host);
          hostRefusal = undefined;
        } catch (error) { hostRefusal = registrationRefusal(error); }
      }
    }
    let lastActivityRevision = -1;
    let lastObserved = 0;
    let writes = Promise.resolve();
    const observe = (force = false, runtime?: ComputerRuntime) => {
      if (
        !userId ||
        role !== 'daemon' ||
        registry.peer(userId, role) !== joined
      )
        return;
      if (!force && Date.now() - lastObserved < 60_000) return;
      lastObserved = Date.now();
      const current = { ...identity };
      writes = writes
        .then(async () => {
          if (registry.peer(userId, 'daemon') !== joined) return;
          if (authenticate === defaultAuthenticate) {
            const { devicePrincipal } = await import('../lib/devicePrincipal.js');
            const { registerDevice, deviceRegistrationProofs } = await import('../lib/accountDevices.js');
            const { withDatabaseTransaction } = await import('../lib/db.js');
            const auth = devicePrincipal(c);
            const proofs = deviceRegistrationProofs(c);
            await withDatabaseTransaction(async () => {
              await computers.observe(userId, current.id, current.name, host);
              // On a handshake without a device ID, wait for hello before binding a proof.
              if (auth && (current.id !== 'legacy' || !proofs.installation)) {
                await registerDevice(userId, auth, { installationId: current.id, name: current.name, kind: 'desktop', appVersion: (runtime ?? runtimes.get(userId))?.appVersion }, 'computer', proofs);
              }
            });
            // This key is now a computer's, so anything it opened as an app ends.
            if (host?.kind === 'credential') disconnectAppSockets(host.hash);
          } else await computers.observe(userId, current.id, current.name);
          if (registry.peer(userId, 'daemon') !== joined) return;
          if (runtime) {
            runtimes.set(userId, runtime);
            runtimeComputers.set(userId, current.id);
          }
          // Reading the roster is independent of acknowledging registration.
          void pushPresence(userId);
        })
        .catch(error => {
          lastObserved = 0;
          const refusal = registrationRefusal(error);
          if ((runtime || refusal[0] === 4401) && joined && registry.peer(userId, 'daemon') === joined) {
            codeControllers?.detach(userId, joined);
            runtimes.delete(userId);
            runtimeComputers.delete(userId);
            refuseSocket(joined, ...refusal);
          }
        });
    };

    return {
      onOpen(_evt, ws) {
        if (deviceGeneration !== deviceEpoch() || deletionEpoch !== accountEpoch) {
          refuseSocket(ws, 4401, 'Please reconnect');
          return;
        }
        if (!userId) {
          refuseSocket(ws, 4401, 'unauthorized');
          return;
        }
        if (hostRefusal) {
          refuseSocket(ws, ...hostRefusal);
          return;
        }
        if (role === 'daemon' && (computerSetupChanging(userId) || setupEpoch !== computerSetupEpoch(userId))) {
          refuseSocket(ws, 4401, 'Computer connection not authorized');
          return;
        }
        if (!role) {
          refuseSocket(ws, 4400, 'role query must be "phone" or "daemon"');
          return;
        }
        if (credential?.startsWith('luc_pc_')) {
          trackCredential(credential, ws.raw);
          // A revocation during authentication requires a fresh handshake. Keep
          // onOpen synchronous so the daemon's immediate hello is never dropped.
          if (epoch !== credentialEpoch(credential)) {
            refuseSocket(ws, 4401, 'Computer disconnected');
            return;
          }
          if (role === 'phone') {
            trackAppSocket(credential, ws.raw);
            if (appKeyEpoch !== appEpoch(credential)) {
              refuseSocket(ws, 4401, 'unauthorized');
              return;
            }
          }
        }
        // Turned away because another device holds the room: `join` has already told it so
        // and closed it, so it never becomes this room's peer — no replay, no presence, and
        // nothing for the heartbeat to reap.
        if (
          !registry.join(userId, role, ws, {
            machine,
            deviceId,
            principal: user?.principal,
            takeover: takeover && (role === 'phone' || authenticate !== defaultAuthenticate),
            observe: observeOnly,
            explicitControl,
            automaticControl,
            profile: profile.success ? profile.data : undefined,
          })
        )
          return;
        trackDevice(user?.principal, ws.raw);
        joined = ws;
        trackForHeartbeat(ws.raw);
        if (role === 'daemon') {
          if (codeControllers && routed && user?.verifiedCodeHost && user.verifiedCodeHost === deviceId &&
              c.req.query('codeController') === '1') {
            ws.raw?.on('pong', () => {
              if (registry.peer(userId, 'daemon') === ws) codeControllers.publish(userId, true);
            });
            stopObservingSetup = observeComputerSetup(userId, () => {
              if (registry.peer(userId, 'daemon') !== ws) return;
              if (setupEpoch !== computerSetupEpoch(userId)) codeControllers.detach(userId, ws);
              else codeControllers.publish(userId);
            });
          }
          runtimes.delete(userId);
          runtimeComputers.delete(userId);
          // Current daemons send hello immediately. Register once with their
          // actual runtime rather than writing a partial record first.
          if (!routed) observe(true);
        }
        // Buffer replay (#88): a (re)joining phone first receives any frames from
        // turns that ran while its socket was gone — including the terminal `done`
        // that carries the full answer — then live forwarding resumes. The phone
        // drops anything it already processed by `seq`, so replay can't double text.
        if (role === 'phone') {
          if (codeControllers && deviceId && user?.verifiedCodeDevice)
            codeControllers.registerAccess(ws, { deviceId: user.verifiedCodeDevice, installationId: deviceId, releaseId });
          codeControllers?.publish(userId);
          if (c.req.query('features') === 'expanded') expanded.add(ws);
          ws.send(
            JSON.stringify({
              type: 'presence',
              ...registry.presence(userId),
              readOnly: registry.readOnly(userId, ws),
              ...registry.controlPresence(userId, ws),
              relay: relayCapabilities,
              guardedCodeSend: 1,
              guardedFileUpload: 1,
            }),
          );
          registry.replayTo(userId, ws);
        }
        // Presence transparency: a joining phone learns the daemon's state
        // immediately; a joining daemon updates whatever phone is watching.
        void pushPresence(userId);
      },

      onMessage(evt, ws) {
        if (
          !userId ||
          !role ||
          (registry.peer(userId, role) !== ws &&
            !registry.isObserver(userId, ws))
        )
          return;
        const raw = ws.raw as Aliveable | undefined;
        if (raw) raw.isAlive = true;
        let data = evt.data as string | ArrayBuffer | Uint8Array;
        if (role === 'phone' && computerSetupChanging(userId) && !isKeepalive(data)) {
          const routing = requestRouting(data);
          if (routing) ws.send(JSON.stringify({ type: 'error', requestId: routing.requestId,
            code: 'computer_offline', retryable: true, message: 'The paired computer is changing. Try again.' }));
          return;
        }
        let automaticCommand = false;
        const receivedAt = role === 'phone' && profile.success && profile.data.kind === 'desktop' ? codeTrace.now() : undefined;
        let tracedRequest: { id: string; attempt: number } | undefined;
        if (role === 'phone' && registry.automaticControl(ws)) {
          try {
            const envelope = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data));
            if (envelope?.type === 'client_activity') {
              const activity = DeviceActivitySchema.safeParse(envelope);
              if (activity.success && registry.activity(userId, ws, activity.data.state)) {
                codeControllers?.publish(userId);
                void pushPresence(userId);
              }
              return;
            }
            if (envelope?.type === 'client_command') {
              const request = HarnessRequestSchema.safeParse(envelope.request);
              if (!request.success) {
                if (typeof envelope.request?.id === 'string') ws.send(JSON.stringify({ type: 'error', requestId: envelope.request.id,
                  code: 'invalid_request', retryable: false, message: 'This action is not supported by the connected relay.' }));
                return;
              }
              if (receivedAt !== undefined && isOrdinaryCodeTraceRequest(request.data)) {
                const attempt = codeTrace.next(request.data.id, 'relay_received', receivedAt);
                if (attempt !== undefined) tracedRequest = { id: request.data.id, attempt };
              }
              const reject = (message: string) => {
                if (tracedRequest) codeTrace.emit(tracedRequest.id, 'relay_unrouted', undefined, tracedRequest.attempt);
                ws.send(JSON.stringify({ type: 'error', requestId: request.data.id,
                  code: 'interaction_changed', retryable: false, message }));
              };
              if (!canRoute(userId, envelope.computerId)) {
                reject('The connected computer changed or is offline. Your action was not sent.'); return;
              }
              // Outbox delivery and its attachment chunks need the same live controller tenure.
              if ((request.data.kind === 'code' || request.data.kind === 'file-upload') && envelope.claimAttention === false &&
                  (registry.peer(userId, 'phone') !== ws || envelope.revision !== registry.controlPresence(userId, ws).controlRevision)) {
                reject('Code control changed. Your saved action was not sent.'); return;
              }
              // Terminal bytes from a former input session must never reach the shell.
              if (request.data.kind === 'workspace-io' &&
                ['terminalWrite', 'terminalResize'].includes(request.data.command.operation.action) &&
                registry.isObserver(userId, ws) &&
                envelope.revision !== registry.controlPresence(userId, ws).controlRevision) {
                reject('Terminal input changed devices. Focus the terminal before typing again.'); return;
              }
              if (envelope.claimAttention !== false && registry.activity(userId, ws, 'input')) {
                codeControllers?.publish(userId);
                void pushPresence(userId);
              }
              automaticCommand = true;
              data = JSON.stringify(request.data);
            }
          } catch { /* Malformed requests are handled by the ordinary protocol path. */ }
        }
        // Reserved server control frames never pass between phones and computers.
        // Allow for JSON escaping and delimiters across the full shared
        // feature and permission budgets without parsing large user payloads.
        const controlLimit = role === 'daemon' ? 256 * 1024 : 32_768;
        const controlText = typeof data === 'string' ? data
          : data.byteLength < controlLimit ? new TextDecoder().decode(data) : '';
        if (controlText.length < controlLimit) {
          try {
            const frame = JSON.parse(controlText);
            if (frame?.type === RELAY_CODE_CONTROLLER_TYPE) return;
            if (frame?.type === 'client_hello') {
              const parsed = ControlDeviceProfileSchema.safeParse(frame);
              if (role === 'phone' && parsed.success) {
                registry.identify(userId, ws, parsed.data);
                void pushPresence(userId);
              }
              return;
            }
            if (frame?.type === 'coding_activity') {
              const parsed = CodingActivitySnapshotSchema.safeParse(frame);
              if (role === 'daemon' && parsed.success && parsed.data.computerId === identity.id
                && parsed.data.revision > lastActivityRevision) {
                lastActivityRevision = parsed.data.revision;
                codingActivityRelay.accept(userId, ws, parsed.data);
              }
              return;
            }
            if (frame?.type === 'computer_alert') {
              if (role === 'daemon' && identity) void computerAlerts.receive(userId, identity, frame);
              return;
            }
            if (frame?.type === 'computer_hello') {
              if (role !== 'daemon') return;
              const hello = ComputerHelloSchema.safeParse(frame);
              if (!hello.success) {
                codeControllers?.detach(userId, ws);
                refuseSocket(ws, 4400, 'Incompatible computer registration');
                return;
              }
              if (deviceId && hello.data.id !== deviceId) {
                codeControllers?.detach(userId, ws);
                refuseSocket(ws, 4401, 'Computer identity changed');
                return;
              }
              identity = { id: hello.data.id, name: hello.data.name };
              latestHelloRuntime = hello.data.runtime;
              codeControllers?.runtimeChanged(userId, ws, latestHelloRuntime);
              observe(true, hello.data.runtime);
              return;
            }
            if (frame?.type === 'daemon_update_probe' || frame?.type === 'daemon_update_ready') {
              const probe = DaemonUpdateProbeSchema.safeParse(frame);
              if (role === 'daemon' && probe.success) {
                const computerId = identity.id;
                // Wait for this socket's hello write, then exercise the same
                // identity gate and phone-to-daemon bridge as client commands.
                void writes.then(() => {
                  if (registry.peer(userId, 'daemon') !== ws || !canRoute(userId, computerId)) return;
                  const runtime = runtimes.get(userId);
                  const version = runtime?.appVersion;
                  if (version && version !== probe.data.version) return;
                  registry.forward(userId, 'phone', JSON.stringify({
                    ...probe.data, type: 'daemon_update_ready', ...(routed ? { computerId } : {}),
                  }));
                  const binding = { computerId, nonce: probe.data.nonce, protocol: COMPUTER_PROTOCOL, version: probe.data.version };
                  if (routed && user?.verifiedCodeHost === computerId && c.req.query('codeController') === '1' &&
                      setupEpoch === computerSetupEpoch(userId) &&
                      matchesCodeControllerRuntime(runtime, binding) && matchesCodeControllerRuntime(latestHelloRuntime, binding))
                    codeControllers?.attach(userId, ws, binding);
                }).catch(() => refuseSocket(ws, 1011, 'Computer routing failed'));
              }
              return;
            }
          } catch { /* ordinary opaque frame */ }
        }
        if (role === 'daemon' && identity && controlText.includes('coding_progress')) {
          try { void progressAlerts.receive(userId, identity.id, JSON.parse(controlText)); } catch { /* malformed frame */ }
        }
        if (role === 'daemon' && captureBridge.receive(userId, data)) return;
        // Keepalive control frame: already marked alive above; echo a pong so the SENDER
        // has proof of life (RN can't see protocol pongs). Never forwarded to the peer —
        // it's a routing/control header, not message content.
        if (isKeepalive(data)) {
          ws.send('{"t":"kb"}');
          return;
        }
        // Heartbeats only prove the socket is alive. Persist actual activity so
        // an idle paired computer does not keep Neon awake. lastSeenAt can predate
        // an idle disconnect; this trades timestamp precision for compute savings.
        // Decision and follow-up history: https://github.com/opencore-x/lucidity/issues/404
        observe();
        const runtime = runtimes.get(userId);
        if (role === 'phone' && runtime?.managedUpdates === 1) {
          const state = updateWorkState(userId, runtimeComputers.get(userId), deviceId, releaseId, runtime.protocol);
          if (state !== 'ready') {
            let request: { id?: string; kind?: string; targetId?: string; command?: { action?: string; operation?: { action?: string } } } = {};
            try { request = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)) ?? {}; } catch {}
            const control = ['cancel', 'permission', 'steer', 'queue-control', 'pull', 'progress-check'].includes(request.kind ?? '')
              || (request.kind === 'automation' && request.command?.action === 'cancel')
              // Existing terminals hold an update-admission lease. Let their
              // owner read output or exit them while new work is paused.
              || (request.kind === 'workspace-io' && ['terminalRead', 'terminalWrite', 'terminalResize', 'stopRun', 'shellList', 'shellStop'].includes(request.command?.operation?.action ?? ''));
            if (!control) {
              if (typeof request.id === 'string') ws.send(JSON.stringify({ type: 'error', requestId: request.id,
                code: 'computer_update_required', retryable: false,
                message: state === 'update_app' ? 'Update Lucidity on this device to use your computer.' :
                  state === 'update_computer' ? 'Your computer is updating. Try again when it finishes.' :
                    'Checking computer compatibility. Try again when connected.',
              }));
              return;
            }
          }
        }
        if (registry.isObserver(userId, ws) && !automaticCommand) {
          // Pull is output recovery, never execution. Settings/catalog reads are safe too.
          let request: { id?: string; kind?: string } = {};
          try {
            if (typeof data === 'string') {
              const parsed = JSON.parse(data);
              if (!parsed || typeof parsed !== 'object') return;
              request = parsed;
            }
          } catch {
            return;
          }
          if (!observerMaySend(request)) {
            if (request.id)
              ws.send(
                JSON.stringify({
                  type: 'error',
                  requestId: request.id,
                  message:
                    'This device is observing. Choose Use here before controlling AI work.',
                }),
              );
            return;
          }
        }
        // Opaque bridge to the counterpart. evt.data is forwarded untouched; a
        // Node `ws` Buffer is already a Uint8Array, so it satisfies send().
        const delivered = registry.forward(userId, role, data);
        if (tracedRequest) codeTrace.emit(tracedRequest.id, delivered ? 'relay_forwarded' : 'relay_unrouted', undefined, tracedRequest.attempt);
        // Daemon offline (e.g. mid-reconnect after an API restart): fail the phone
        // FAST with a correlated error instead of letting it wait out its timeout.
        if (!delivered && role === 'phone') {
          const routing = requestRouting(data);
          if (routing) {
            ws.send(
              JSON.stringify({
                type: 'error',
                requestId: routing.requestId,
                retryable: routing.pull,
                code: 'computer_offline',
                message:
                  'Your computer is not connected. Connect a computer to run AI work. Your saved output is still available; new requests are not queued automatically.',
              }),
            );
          }
        }
      },

      onClose(evt) {
        stopObservingSetup?.();
        if (userId && role && joined) {
          if (role === 'daemon' && registry.peer(userId, role) === joined) {
            runtimes.delete(userId);
            runtimeComputers.delete(userId);
            codingActivityRelay.disconnect(userId, joined);
          }
          registry.leave(userId, role, joined);
          if (role === 'phone') { codeControllers?.dropped(userId, joined, evt.code); codeControllers?.publish(userId); }
          void pushPresence(userId); // daemon dropped → tell the phone it's offline
        }
      },

      onError() {
        stopObservingSetup?.();
        if (userId && role && joined) {
          if (role === 'daemon' && registry.peer(userId, role) === joined) {
            runtimes.delete(userId);
            runtimeComputers.delete(userId);
            codingActivityRelay.disconnect(userId, joined);
          }
          registry.leave(userId, role, joined);
          if (role === 'phone') codeControllers?.publish(userId);
          void pushPresence(userId);
        }
      },
    };
  });
}

/**
 * Push a server-originated frame to a user's phone. Returns whether a phone was
 * connected to receive it.
 *
 * This is the FIRST cross-user path in the room. Everything else here bridges one
 * user's two peers and forwards opaquely; chat needs user A's action to reach user
 * B's socket. It is deliberately a separate function built on `peer()` — the same
 * mechanism `pushPresence` already uses — rather than a loosening of `forward()`,
 * because `forward()` carries the daemon↔phone turn-buffer semantics and those
 * guarantees should not get weaker as a side effect of adding chat.
 *
 * Not a delivery guarantee, and not a source of truth: the message is already
 * committed to the database before this is called. A false return (or a frame lost
 * to a half-open socket) costs nothing but immediacy — the recipient's next fetch
 * still has it. That's also the signal #363 needs: no phone here means send a push.
 */
export function notifyUser(userId: string, payload: unknown): boolean {
  let delivered = false;
  for (const phone of registry.phones(userId)) {
    try {
      phone.send(JSON.stringify(payload));
      delivered = true;
    } catch {
      /* closed */
    }
  }
  return delivered;
}

/** Whether a user currently has a phone attached — the presence check that decides
 *  socket-versus-push. Kept separate from `notifyUser` so a caller can branch before
 *  building a payload it may not need. */
export function isPhoneConnected(userId: string): boolean {
  return registry.phones(userId).length > 0;
}

/** Start the heartbeat sweep. Call once after the server is listening. */
export function startRoomHeartbeat(
  intervalMs: number = DEFAULT_HEARTBEAT_MS,
): () => void {
  const timer = setInterval(() => {
    // Belt-and-suspenders TTL bound: drop replay buffers nobody reconnected to,
    // even for a user whose phone AND daemon are fully offline (no forward/replay
    // would otherwise sweep them). Lazy eviction on forward/replay covers the rest.
    registry.sweepExpired();
    codingActivityRelay.sweep();
    sweepUpdateConnections();
    for (const raw of liveSockets) {
      if ((raw as Aliveable).isAlive === false) {
        raw.terminate();
        liveSockets.delete(raw);
        continue;
      }
      (raw as Aliveable).isAlive = false;
      try {
        raw.ping();
      } catch {
        liveSockets.delete(raw);
      }
    }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Live room counts — for a health/debug endpoint. */
export function getRoomStats(): RoomStats {
  return registry.stats();
}
