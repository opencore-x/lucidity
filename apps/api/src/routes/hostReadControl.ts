import { createHash } from 'node:crypto';
import { accountDevices, and, computerCredentials, eq, isNull } from '@lucidity/db';
import type { Context } from 'hono';
import {
  DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER, HostWriteEvidenceSchema, HostWriteOfferSchema,
  SAME_HOST_MAIN_FEATURE,
  type HostReadEvidence, type HostWriteEvidence,
} from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { boundComputer, readComputerRecord } from '../lib/computerHostAuth.js';
import { db } from '../lib/db.js';
import { devicePrincipal } from '../lib/devicePrincipal.js';
import { createHostReadControl } from '../room/hostReadControl.js';
import { hostReadRuntime } from '../room/index.js';
import { hostReadUpdatePending, hostReadUpdateReady } from '../room/updates.js';

async function principal(c: Context) {
  const auth = devicePrincipal(c);
  if (auth?.authKind !== 'credential') return;
  const user = await getCurrentUser(c);
  return { accountId: user.id, principal: auth.principal };
}

async function installedDevice(accountId: string, principal: string, desktop: boolean) {
  const [credential] = await db.select({ id: computerCredentials.id }).from(computerCredentials)
    .where(and(eq(computerCredentials.userId, accountId), eq(computerCredentials.keyHash, principal),
      eq(computerCredentials.desktop, desktop)));
  if (!credential) return;
  const [row] = await db.select().from(accountDevices).where(and(eq(accountDevices.userId, accountId),
    eq(accountDevices.principal, principal), eq(accountDevices.role, desktop ? 'access' : 'computer'),
    eq(accountDevices.kind, 'desktop'), eq(accountDevices.authKind, 'credential'), isNull(accountDevices.revokedAt)));
  if (row?.installationProofHash && row.installationGroupId) return row;
}

async function pairedHost(accountId: string) {
  const paired = await boundComputer(await readComputerRecord(accountId));
  if (!paired?.setupManaged || !paired.keyHash) return;
  const host = await installedDevice(accountId, paired.keyHash, false);
  if (host?.installationId !== paired.id || !host.installationProofHash) return;
  return { paired, proof: host.installationProofHash, principal: paired.keyHash };
}

/** The live runtime when it may serve reads, null when that cannot be judged yet and
 * undefined when it is refused. The daemon socket often returns later than HTTPS does. */
function ready(accountId: string, computerId: string, deviceId: string, release: string) {
  const runtime = hostReadRuntime?.(accountId, computerId);
  if (!runtime) return null;
  if (runtime.managedUpdates !== 1 || !runtime.appVersion) return;
  if (hostReadUpdateReady(accountId, computerId, deviceId, release, runtime.appVersion, runtime.protocol)) return runtime;
  if (hostReadUpdatePending(accountId, computerId, deviceId, release, runtime.protocol)) return null;
}

async function current(e: HostReadEvidence, group?: string, feature?: string) {
  const [host, desktop] = await Promise.all([pairedHost(e.accountId), installedDevice(e.accountId, e.desktop, true)]);
  if (!host || !desktop || desktop.installationId !== e.deviceId || desktop.installationProofHash !== e.desktopProof ||
      (group !== undefined && desktop.installationGroupId !== group) ||
      host.paired.id !== e.computerId || host.paired.pairedAt.toISOString() !== e.pairedAt ||
      host.principal !== e.host || host.proof !== e.hostProof) return false;
  const runtime = ready(e.accountId, e.computerId, e.deviceId, e.release);
  if (runtime === null) return null;
  if (runtime?.appVersion !== e.version || runtime?.protocol !== e.protocol) return false;
  return feature && !runtime.features.includes(feature) ? null : true;
}

/** `group` is the identity the relay names for this Desktop when it holds Code control. */
async function desktopBinding(c: Context, release: string) {
  const identity = await principal(c);
  if (!identity) return;
  const { accountId, principal: desktop } = identity;
  const [device, host] = await Promise.all([installedDevice(accountId, desktop, true), pairedHost(accountId)]);
  if (!device?.installationProofHash || !host) return;
  const deviceId = device.installationId;
  const computerId = host.paired.id;
  const runtime = ready(accountId, computerId, deviceId, release);
  if (runtime === null) {
    // A wrong installation proof is refused whether or not the computer is ready.
    const proves = (header: string, expected: string) =>
      createHash('sha256').update(c.req.header(header) ?? '').digest('hex') === expected;
    return proves(DEVICE_INSTALLATION_PROOF_HEADER, device.installationProofHash) &&
      proves(DEVICE_LOCAL_COMPUTER_PROOF_HEADER, host.proof) ? null : undefined;
  }
  if (!runtime?.appVersion) return;
  return { group: device.installationGroupId!, binding: {
    accountId, deviceId, desktop, desktopProof: device.installationProofHash, computerId, host: host.principal,
    hostProof: host.proof, pairedAt: host.paired.pairedAt.toISOString(), version: runtime.appVersion, protocol: runtime.protocol,
  } };
}

async function hostIdentity(c: Context) {
  const identity = await principal(c);
  if (identity && (await pairedHost(identity.accountId))?.principal === identity.principal) return identity;
}

export default createHostReadControl({
  enabled: () => process.env.LUCIDITY_HOST_READ_CONTROL === '1',
  async desktop(c, release) {
    const found = await desktopBinding(c, release);
    return found && found.binding;
  },
  host: hostIdentity,
  current: evidence => current(evidence),
});

/** A separate grant with its own switch, offers and shapes. A read grant never reaches this route. */
export const hostWriteControl = createHostReadControl<HostWriteEvidence>({
  enabled: () => process.env.LUCIDITY_HOST_WRITE_CONTROL === '1',
  contract: { offer: HostWriteOfferSchema, evidence: HostWriteEvidenceSchema, maxSize: 48_000 },
  async desktop(c, release) {
    const found = await desktopBinding(c, release);
    return found && { ...found.binding, controllerDeviceId: found.group };
  },
  host: hostIdentity,
  current: evidence => current(evidence, evidence.controllerDeviceId, evidence.checkouts && SAME_HOST_MAIN_FEATURE),
});
