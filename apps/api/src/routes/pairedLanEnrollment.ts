import { createHash } from 'node:crypto';
import { accountDevices, and, eq, isNotNull, isNull } from '@lucidity/db';
import { DEVICE_INSTALLATION_PROOF_HEADER, DeviceInstallationProofSchema } from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { boundComputer, readComputerRecord } from '../lib/computerHostAuth.js';
import { db } from '../lib/db.js';
import { devicePrincipal } from '../lib/devicePrincipal.js';
import { hostReadRuntime } from '../room/index.js';
import { hostReadUpdateReady } from '../room/updates.js';
import { createPairedLanEnrollmentControl, lanPairGeneration } from './pairedLanEnrollmentControl.js';

async function host(accountId: string) {
  const paired = await boundComputer(await readComputerRecord(accountId));
  if (!paired?.setupManaged || !paired.id || !paired.keyHash) return;
  const [row] = await db.select().from(accountDevices).where(and(eq(accountDevices.userId, accountId),
    eq(accountDevices.principal, paired.keyHash), eq(accountDevices.installationId, paired.id),
    eq(accountDevices.role, 'computer'), eq(accountDevices.authKind, 'credential'), isNull(accountDevices.revokedAt)));
  if (!row?.installationGroupId || !row.installationProofHash) return;
  return { paired, row, generation: lanPairGeneration(row.id, paired.pairedAt.toISOString()) };
}

function client(row: typeof accountDevices.$inferSelect | undefined) {
  if (!row || row.revokedAt || row.role !== 'access' || !row.installationGroupId || !row.installationProofHash) return;
  if ((row.kind === 'desktop' && row.authKind === 'credential') ||
      ((row.kind === 'phone' || row.kind === 'tablet') && row.authKind === 'clerk')) return row;
}

export default createPairedLanEnrollmentControl({
  enabled: () => process.env.LUCIDITY_PAIRED_LAN_ENROLLMENT === '1',
  writes: () => process.env.LUCIDITY_PAIRED_LAN_WRITES === '1',
  async authenticate(c, role) {
    const identity = devicePrincipal(c);
    const proof = DeviceInstallationProofSchema.safeParse(c.req.header(DEVICE_INSTALLATION_PROOF_HEADER));
    if (!identity || !proof.success || identity.authKind === 'api-key') return;
    const account = await getCurrentUser(c);
    const proofHash = createHash('sha256').update(proof.data).digest('hex');
    if (role === 'host') {
      if (identity.authKind !== 'credential') return;
      const installed = await host(account.id);
      if (installed?.row.principal === identity.principal && installed.row.installationProofHash === proofHash)
        return { accountId: account.id, deviceRecord: installed.row.id,
          computerId: installed.row.installationId, generation: installed.generation };
      return;
    }
    const [row] = await db.select().from(accountDevices).where(and(eq(accountDevices.userId, account.id),
      eq(accountDevices.principal, identity.principal), eq(accountDevices.authKind, identity.authKind)));
    if (client(row)?.installationProofHash === proofHash) return { accountId: account.id, deviceRecord: row!.id };
  },
  async deviceRemoved(c, pair) {
    const identity = devicePrincipal(c);
    const proof = DeviceInstallationProofSchema.safeParse(c.req.header(DEVICE_INSTALLATION_PROOF_HEADER));
    if (!identity || identity.authKind === 'api-key' || !proof.success) return false;
    const [row] = await db.select({ id: accountDevices.id }).from(accountDevices).where(and(
      eq(accountDevices.id, pair.deviceRecord), eq(accountDevices.userId, pair.peer.accountId),
      eq(accountDevices.installationId, pair.peer.deviceId), eq(accountDevices.role, 'access'),
      eq(accountDevices.principal, identity.principal), eq(accountDevices.authKind, identity.authKind),
      eq(accountDevices.installationProofHash, createHash('sha256').update(proof.data).digest('hex')),
      isNotNull(accountDevices.revokedAt)));
    return !!row;
  },
  async pairing(accountId, deviceRecord) {
    const [installed, [row]] = await Promise.all([host(accountId), db.select().from(accountDevices)
      .where(and(eq(accountDevices.userId, accountId), eq(accountDevices.id, deviceRecord)))]);
    const access = client(row);
    if (!installed || !access) return;
    const devices = await db.select({ group: accountDevices.installationGroupId }).from(accountDevices)
      .where(and(eq(accountDevices.userId, accountId), eq(accountDevices.installationId, access.installationId),
        eq(accountDevices.role, 'access'), isNull(accountDevices.revokedAt)));
    if (devices.some(device => device.group !== access.installationGroupId)) return;
    return { host: installed.row.id, generation: installed.generation, computerId: installed.row.installationId,
      deviceId: access.installationId, controllerDeviceId: access.installationGroupId!, clientRelease: access.appVersion };
  },
  compatibility(accountId, computerId, deviceId, release) {
    const runtime = hostReadRuntime?.(accountId, computerId);
    if (runtime?.managedUpdates === 1 && runtime.appVersion &&
        hostReadUpdateReady(accountId, computerId, deviceId, release, runtime.appVersion, runtime.protocol))
      return { protocol: runtime.protocol, daemonRelease: runtime.appVersion };
  },
});
