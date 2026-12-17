import { createHash } from 'node:crypto';
import { accountDevices, users, computerCredentials, computers, apiKeys, quickCaptureCredentials, watchCaptureCredentials, codingActivities, reminderDevices, eq, and, isNull, sql } from '@lucidity/db';
import { uuidv7 } from 'uuidv7';
import {
  availableDeviceName, DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER,
  DeviceInstallationProofSchema, type AccountDevice, type DeviceList, type RegisterDevice,
} from '@lucidity/shared';
import type { Context } from 'hono';
import { db, withDatabaseTransaction } from './db.js';
import { type DevicePrincipal } from './devicePrincipal.js';
import { notFoundError, createError } from './errors.js';
import { disconnectDevice } from '../room/deviceSockets.js';
import { disconnectCredential } from '../room/credentialSockets.js';
import { boundComputer, readComputerRecord } from './computerHostAuth.js';

type DeviceRow = typeof accountDevices.$inferSelect;
type Proofs = { installation?: string; localComputer?: string };

export function deviceRegistrationProofs(c: Context): Proofs {
  const parse = (header: string) => DeviceInstallationProofSchema.safeParse(c.req.header(header)).data;
  return { installation: parse(DEVICE_INSTALLATION_PROOF_HEADER), localComputer: parse(DEVICE_LOCAL_COMPUTER_PROOF_HEADER) };
}

const hash = (proof: string) => createHash('sha256').update(proof).digest('hex');

export async function assertDeviceAllowed(principal: string) {
  const [row] = await db.select({ revokedAt: accountDevices.revokedAt }).from(accountDevices).where(eq(accountDevices.principal, principal)).limit(1);
  if (row?.revokedAt) throw createError('DEVICE_REVOKED', 'This device was removed. Sign in again.', 401);
}
export async function registerDevice(userId: string, auth: DevicePrincipal, profile: RegisterDevice, role: 'computer' | 'access' = 'access', proofs: Proofs = {}) {
  return withDatabaseTransaction(async () => {
    // Serialize registration and removal, including first registration of the same identity.
    await db.execute(sql`SELECT id FROM ${users} WHERE id = ${userId} FOR UPDATE`);
    const { reminderDeviceId, localComputerId, ...storedProfile } = profile;
    if (reminderDeviceId) await db.update(reminderDevices).set({ sessionPrincipal: auth.principal })
      .where(and(eq(reminderDevices.userId, userId), eq(reminderDevices.id, reminderDeviceId)));
    const rows = await db.select().from(accountDevices).where(eq(accountDevices.userId, userId));
    const current = rows.find(row => row.principal === auth.principal);
    if (current?.revokedAt) throw createError('DEVICE_REVOKED', 'This device was removed. Sign in again.', 401);
    const active = rows.filter(row => !row.revokedAt);
    const id = current?.id ?? uuidv7();
    const now = new Date();
    const installationProofHash = proofs.installation ? hash(proofs.installation) : undefined;
    // A bound sign-in cannot be moved to a different installation by a later registration.
    const matching = installationProofHash && !current?.installationGroupId
      ? active.filter(row => row.installationProofHash === installationProofHash &&
          row.installationId === profile.installationId && row.role === role && row.kind === profile.kind)
      : [];
    const recognized = matching[0];
    const named = matching.filter(row => row.customName).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    const group = installationProofHash && !current?.installationGroupId ? {
      installationProofHash,
      installationGroupId: recognized?.installationGroupId ?? id,
      installationFirstSeenAt: recognized?.installationFirstSeenAt ?? current?.createdAt ?? now,
    } : {};
    const reviewedAt = recognized
      ? new Date(Math.max(...matching.map(row => row.reviewedAt.getTime()),
          current && current.reviewedAt > current.createdAt ? current.reviewedAt.getTime() : 0))
      : undefined;
    // Co-location is presentation metadata only, checked against a live host registration on reads.
    const localLink = role === 'access' && profile.kind === 'desktop' && localComputerId && proofs.localComputer &&
      (!current?.installationProofHash || current.installationProofHash === installationProofHash)
      ? { localComputerId, localComputerProofHash: hash(proofs.localComputer) }
      : {};
    if (current) {
      const [updated] = await db.update(accountDevices).set({
        lastSeenAt: now, appVersion: profile.appVersion ?? current.appVersion,
        ...(current.installationGroupId ? {} : { kind: profile.kind, role, installationId: profile.installationId }),
        ...group, ...localLink, reviewedAt,
        ...(!current.customName && named ? { name: named.name, customName: true } : {}),
      }).where(eq(accountDevices.id, current.id)).returning();
      return updated!;
    }
    if (active.length >= 100) throw createError('DEVICE_LIMIT', 'Remove an unused device before adding another.', 409);
    const name = named?.name ?? recognized?.name ?? availableDeviceName(profile.name, active.map(row => row.name));
    const [created] = await db.insert(accountDevices).values({
      id, userId, ...auth, ...storedProfile, ...group, ...localLink, name, role, createdAt: now, lastSeenAt: now,
      reviewedAt: reviewedAt ?? now, customName: !!named,
    }).returning();
    return created!;
  });
}

const groupId = (row: DeviceRow) => row.installationGroupId ?? row.id;
const firstSeen = (row: DeviceRow) => row.installationFirstSeenAt ?? row.createdAt;

export function accountDeviceRoster(rows: DeviceRow[], principal: string, connected: (principal: string) => boolean, controllerPrincipal: string | undefined): DeviceList {
  const current = rows.find(row => row.principal === principal);
  const devices = rows.map((row): AccountDevice => {
    const online = connected(row.principal);
    const localHost = row.role === 'access' && row.localComputerId && row.localComputerProofHash
      ? rows.find(host => host.role === 'computer' && host.installationId === row.localComputerId &&
        host.installationProofHash === row.localComputerProofHash)
      : undefined;
    return {
      id: row.id, installationId: row.installationId, name: row.name, kind: row.kind as AccountDevice['kind'],
      role: row.role as AccountDevice['role'], appVersion: row.appVersion,
      createdAt: firstSeen(row).toISOString(), signedInAt: row.createdAt.toISOString(), lastSeenAt: row.lastSeenAt.toISOString(),
      customName: row.customName,
      installationGroupId: row.installationGroupId ?? undefined,
      localComputerId: localHost?.installationId,
      computerGroupId: localHost ? groupId(localHost) : undefined,
      sharedCredential: row.authKind === 'api-key', current: row.principal === principal, connected: online,
      inControl: online && controllerPrincipal === row.principal && row.role === 'access',
    };
  });
  const newDevices: string[] = [];
  if (current) {
    const represented = new Set([groupId(current)]);
    for (const row of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))) {
      if (represented.has(groupId(row)) || firstSeen(row) <= current.reviewedAt) continue;
      represented.add(groupId(row));
      newDevices.push(row.id);
    }
  }
  return { devices, newDevices };
}

export async function reviewAccountDevices(userId: string, principal: string, through: Date) {
  await withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT id FROM ${users} WHERE id = ${userId} FOR UPDATE`);
    const [current] = await db.select().from(accountDevices)
      .where(and(eq(accountDevices.userId, userId), eq(accountDevices.principal, principal), isNull(accountDevices.revokedAt)));
    if (!current) return;
    await db.update(accountDevices).set({ reviewedAt: sql`greatest(${accountDevices.reviewedAt}, ${through.toISOString()}::timestamptz)` })
      .where(and(eq(accountDevices.userId, userId), isNull(accountDevices.revokedAt),
        current.installationGroupId ? eq(accountDevices.installationGroupId, current.installationGroupId) : eq(accountDevices.id, current.id)));
  });
}
export async function renameAccountDevice(userId: string, id: string, name: string) {
  const [row] = await db.update(accountDevices).set({ name, customName: true })
    .where(and(eq(accountDevices.userId, userId), eq(accountDevices.id, id), isNull(accountDevices.revokedAt))).returning();
  if (!row) throw notFoundError('Device not found.');
  return row;
}
export async function removeAccountDevice(userId: string, id: string) {
  const [row] = await db.select().from(accountDevices).where(and(eq(accountDevices.userId, userId), eq(accountDevices.id, id)));
  if (!row) throw notFoundError('Device not found.');
  // Revoke through the issuer that authenticated this session, never through a client-supplied session ID.
  if (row.authKind === 'clerk' && row.sessionId && !row.revokedAt) {
    const secret = row.legacy ? process.env.CLERK_LEGACY_SECRET_KEY : process.env.CLERK_SECRET_KEY;
    if (!secret) throw new Error('The sign-in service is unavailable. Try again.');
    const response = await fetch(`https://api.clerk.com/v1/sessions/${encodeURIComponent(row.sessionId)}/revoke`, {
      method: 'POST', headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000), redirect: 'error',
    });
    if (!response.ok && response.status !== 404) {
      // A previous attempt may have revoked Clerk before the database write failed.
      const check = await fetch(`https://api.clerk.com/v1/sessions/${encodeURIComponent(row.sessionId)}`, {
        headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000), redirect: 'error',
      });
      const session = check.ok ? await check.json() as { status?: string } : undefined;
      if (check.status !== 404 && !['revoked', 'ended', 'expired', 'abandoned', 'removed'].includes(session?.status ?? ''))
        throw new Error('Could not revoke the sign-in session. Try again.');
    }
  }
  await withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT id FROM ${users} WHERE id = ${userId} FOR UPDATE`);
    await db.update(accountDevices).set({ revokedAt: row.revokedAt ?? new Date() })
      .where(and(eq(accountDevices.userId, userId), eq(accountDevices.id, id)));
    await db.update(reminderDevices).set({ disabled: true, updatedAt: new Date() })
      .where(and(eq(reminderDevices.userId, userId), eq(reminderDevices.sessionPrincipal, row.principal)));
    if (row.sessionId) {
      await db.delete(codingActivities).where(and(eq(codingActivities.userId, userId), eq(codingActivities.sessionId, row.sessionId)));
      await db.delete(quickCaptureCredentials).where(and(eq(quickCaptureCredentials.userId, userId), eq(quickCaptureCredentials.sessionId, row.sessionId)));
      await db.delete(watchCaptureCredentials).where(and(eq(watchCaptureCredentials.userId, userId), eq(watchCaptureCredentials.sessionId, row.sessionId)));
    }
    if (row.authKind === 'credential') await db.delete(computerCredentials).where(and(eq(computerCredentials.userId, userId), eq(computerCredentials.keyHash, row.principal)));
    if (row.authKind === 'api-key') await db.delete(apiKeys).where(and(eq(apiKeys.userId, userId), eq(apiKeys.keyHash, row.principal)));
    if (row.role === 'computer') {
      const current = await readComputerRecord(userId);
      if (current?.id && (current.keyHash === row.principal ||
          (!current.keyHash && current.id === row.installationId && !await boundComputer(current)))) {
        await db.update(computers).set({ setupManaged: true, keyHash: null }).where(eq(computers.userId, userId));
      }
    }
  });
  disconnectDevice(row.principal);
  if (row.authKind === 'credential') disconnectCredential(row.principal);
}
